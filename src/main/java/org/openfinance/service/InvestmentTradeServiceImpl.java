package org.openfinance.service;

import static org.openfinance.service.TradeAmounts.divide;
import static org.openfinance.service.TradeAmounts.invalid;
import static org.openfinance.service.TradeAmounts.positive;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.TradeExecution.Source;
import org.openfinance.dto.TradeQuote;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetPriceHistory;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.TransactionNotFoundException;
import org.openfinance.repository.AssetPriceHistoryRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.util.ReportingClock;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class InvestmentTradeServiceImpl implements InvestmentTradeService {
    private final TransactionRepository transactions;
    private final AssetRepository assets;
    private final AssetPriceHistoryRepository prices;
    private final ExchangeRateService rates;
    private final InvestmentMovementService movements;

    @Override
    public Optional<TradeQuote> quote(
            String transferId, Long userId, LocalDate date, LocalDate receiptDate) {
        List<Transaction> pair = transactions.findByTransferId(transferId);
        if (pair.size() != 2 || pair.stream().anyMatch(row -> !userId.equals(row.getUserId())))
            throw new TransactionNotFoundException("Transfer not found or access denied");
        Transaction debit = leg(pair, TransactionType.EXPENSE),
                credit = leg(pair, TransactionType.INCOME);
        LocalDate sent = date == null ? debit.getDate() : date;
        LocalDate settlement =
                receiptDate != null
                        ? receiptDate
                        : debit.getDate().equals(credit.getDate()) ? sent : credit.getDate();
        return pricing(new InvestmentTrade(debit, credit), sent, settlement, true);
    }

    private static Transaction leg(List<Transaction> pair, TransactionType type) {
        return pair.stream()
                .filter(row -> row.getType() == type)
                .findFirst()
                .orElseThrow(TradeAmounts::invalid);
    }

    @Override
    public TransferEdit prepare(TransferEdit edit) {
        InvestmentTrade trade = new InvestmentTrade(edit.source(), edit.receipt());
        edit = trade.normalizeCash(edit);
        TransferUpdateRequest request = edit.request();
        if (!edit.sameRoute()
                || request.getDate() == null
                || !trade.eligible()
                || !trade.edited(request)) {
            if (request.getExecution() != null) throw invalid();
            return edit;
        }
        Optional<TradeQuote> quote = pricing(trade, request.getDate(), edit.settlement(), false);
        if (quote.isEmpty()) {
            if (request.getExecution() != null || request.getReceivedQuantity() != null)
                throw TransferEdit.protectedReceipt();
            // The converted property path retains the dated currency peg and ownership valuation.
            return edit;
        }
        return trade.resolve(edit, quote.get());
    }

    private Optional<TradeQuote> pricing(
            InvestmentTrade trade, LocalDate date, LocalDate settlement, boolean includeLimits) {
        if (!trade.eligible()) return Optional.empty();
        Transaction debit = trade.debit(), credit = trade.credit();
        Asset from = trade.purchase() ? null : holding(debit);
        Asset to = trade.sale() ? null : holding(credit);
        if (managed(from) || managed(to)) return Optional.empty();
        BigDecimal market = reference(trade, from, to, date);
        BigDecimal fee = trade.fee();
        BigDecimal recorded = trade.rate(fee);
        BigDecimal rate = recorded;
        boolean discrepancy = TradeAmounts.discrepancy(rate, market);
        Source recordedSource = trade.recordedSource();
        Source source = recordedSource;
        // A date-only correction preserves the original fill. A later amount edit on the new
        // date may use that day's price, never present an older close as a fresh estimate.
        boolean differentDay =
                recordedSource == Source.HISTORICAL && !date.equals(trade.recordedDate());
        if (differentDay) source = Source.RECORDED;
        if (positive(market) && ((!trade.hasExecution() && discrepancy) || differentDay)) {
            rate = market;
            source = Source.HISTORICAL;
        }
        BigDecimal maximum =
                !includeLimits || from == null
                        ? null
                        : movements.quantityFloor(from, date, debit.getId()).max(BigDecimal.ZERO);
        BigDecimal minimum =
                !includeLimits || to == null
                        ? null
                        : movements
                                .quantityFloor(to, settlement, credit.getId())
                                .negate()
                                .max(BigDecimal.ZERO);
        return Optional.of(
                new TradeQuote(
                        date,
                        trade.recordedDate(),
                        source,
                        recordedSource,
                        rate,
                        fee,
                        recorded,
                        market,
                        discrepancy,
                        trade.cashDecimals(),
                        maximum,
                        minimum));
    }

    private Asset holding(Transaction movement) {
        return assets.findByIdAndUserId(movement.getAssetId(), movement.getUserId())
                .orElseThrow(TradeAmounts::invalid);
    }

    private static boolean managed(Asset asset) {
        return asset != null && (asset.getType() == AssetType.REAL_ESTATE || asset.isPhysical());
    }

    /**
     * Only independent, same-day prices and FX. Opening an editor never refreshes the portfolio.
     */
    private BigDecimal reference(InvestmentTrade trade, Asset from, Asset to, LocalDate date) {
        if (date.isAfter(ReportingClock.today())) return null;
        if (trade.purchase()) return price(to, date, trade.currency()).orElse(null);
        if (trade.sale()) return price(from, date, trade.currency()).orElse(null);
        return price(from, date, to.getCurrency())
                .flatMap(
                        sent ->
                                price(to, date, to.getCurrency())
                                        .map(received -> divide(sent, received)))
                .filter(TradeAmounts::positive)
                .orElse(null);
    }

    private Optional<BigDecimal> price(Asset asset, LocalDate date, String currency) {
        return prices.findByAssetIdAndUserIdAndPriceDate(asset.getId(), asset.getUserId(), date)
                .filter(row -> AssetPriceHistoryWriter.priority(row.getSource()) >= 2)
                .filter(row -> positive(row.getPrice()))
                .flatMap(row -> converted(row, currency));
    }

    private Optional<BigDecimal> converted(AssetPriceHistory row, String currency) {
        if (currency.equalsIgnoreCase(row.getCurrency())) return Optional.of(row.getPrice());
        return rates.storedRateOn(row.getCurrency(), currency, row.getPriceDate())
                .map(rate -> divide(row.getPrice().multiply(rate), BigDecimal.ONE))
                .filter(TradeAmounts::positive);
    }
}
