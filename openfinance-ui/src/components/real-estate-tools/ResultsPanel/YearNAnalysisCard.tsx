import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';
import React from 'react';
import { Calendar, TrendingUp, Home, Key, ArrowRight, AlertCircle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Alert, AlertDescription } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/Table';
import { Trans, useTranslation } from 'react-i18next';
import type { YearNAnalysis } from '@/types/realEstateTools';
import { useAuthContext } from '@/context/AuthContext';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';

export interface YearNAnalysisCardProps {
  analysis: YearNAnalysis;
  targetYear: number;
}

export const YearNAnalysisCard: React.FC<YearNAnalysisCardProps> = ({ analysis, targetYear }) => {
  const { baseCurrency } = useAuthContext();
  const { t } = useTranslation('realEstate');
  const netWorth = new ExactDecimal(decimalValue(analysis, 'netWorth') ?? 0);
  const rentSavings = new ExactDecimal(decimalValue(analysis, 'rentSavings') ?? 0);
  const worthDifference = netWorth.minus(rentSavings);
  const expenseDifference = new ExactDecimal(decimalValue(analysis, 'netExpenseBuy') ?? 0).minus(
    decimalValue(analysis, 'netExpenseRent') ?? 0
  );
  const resaleProfit = new ExactDecimal(decimalValue(analysis, 'propertyValue') ?? 0).minus(
    decimalValue(analysis, 'minimumResalePrice') ?? 0
  );
  const tied = worthDifference.abs().lt('0.005');
  const buyAdvantage = worthDifference.gt(0);
  const minimumPriceAchievable = resaleProfit.gte(0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5" />
            {t('results.analysisYearN', { year: targetYear })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center gap-4 py-4">
            {tied ? (
              <Badge className="text-lg px-4 py-2">{t('comparison.tie')}</Badge>
            ) : buyAdvantage ? (
              <Badge variant="success" className="text-lg px-4 py-2">
                <Home className="mr-2 h-5 w-5" />
                {t('results.buyRecommended')}
              </Badge>
            ) : (
              <Badge variant="warning" className="text-lg px-4 py-2">
                <Key className="mr-2 h-5 w-5" />
                {t('results.rentRecommended')}
              </Badge>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Key Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Buy Scenario */}
        <Card x->
          <CardHeader className="bg-primary/10">
            <CardTitle className="flex items-center gap-2">
              <Home className="h-5 w-5" />
              {t('results.buyScenario')}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <Table>
              <TableBody>
                <TableRow>
                  <TableCell className="font-medium">{t('results.propertyValue')}</TableCell>
                  <TableCell className="text-right text-green-600">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'propertyValue') ?? analysis.propertyValue}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">{t('results.remainingCapital')}</TableCell>
                  <TableCell className="text-right text-red-600">
                    <ConvertedAmount
                      amount={
                        decimalValue(analysis, 'remainingCapital') ?? analysis.remainingCapital
                      }
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">{t('results.accumulatedSavings')}</TableCell>
                  <TableCell className="text-right">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'buySavings') ?? analysis.buySavings ?? 0}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">{t('results.netWorth')}</TableCell>
                  <TableCell className="text-right font-bold text-primary">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'netWorth') ?? analysis.netWorth}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">{t('results.costsTotal')}</TableCell>
                  <TableCell className="text-right">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'totalCostsBuy') ?? analysis.totalCostsBuy}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">{t('results.netExpense')}</TableCell>
                  <TableCell className="text-right text-red-600">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'netExpenseBuy') ?? analysis.netExpenseBuy}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>

            {/* Resale Price Alert */}
            {!minimumPriceAchievable && (
              <Alert variant="warning" className="mt-4">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  <Trans
                    t={t}
                    i18nKey="results.resalePriceAlert"
                    components={{
                      minPrice: (
                        <ConvertedAmount
                          amount={
                            decimalValue(analysis, 'minimumResalePrice') ??
                            analysis.minimumResalePrice
                          }
                          currency={baseCurrency}
                          inline
                        />
                      ),
                      propertyValue: (
                        <ConvertedAmount
                          amount={decimalValue(analysis, 'propertyValue') ?? analysis.propertyValue}
                          currency={baseCurrency}
                          inline
                        />
                      ),
                    }}
                  />
                </AlertDescription>
              </Alert>
            )}

            {minimumPriceAchievable && (
              <Alert variant="success" className="mt-4">
                <TrendingUp className="h-4 w-4" />
                <AlertDescription>
                  <Trans
                    t={t}
                    i18nKey="results.resalePriceSuccess"
                    components={{
                      profit: (
                        <ConvertedAmount
                          amount={resaleProfit.toFixed()}
                          currency={baseCurrency}
                          inline
                        />
                      ),
                    }}
                  />
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>

        {/* Rent Scenario */}
        <Card x->
          <CardHeader className="bg-warning/10">
            <CardTitle className="flex items-center gap-2">
              <Key className="h-5 w-5" />
              {t('results.rentScenario')}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <Table>
              <TableBody>
                <TableRow>
                  <TableCell className="font-medium">{t('results.accumulatedSavings')}</TableCell>
                  <TableCell className="text-right font-bold text-green-600">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'rentSavings') ?? analysis.rentSavings}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">{t('results.netWorth')}</TableCell>
                  <TableCell className="text-right font-bold text-warning">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'rentSavings') ?? analysis.rentSavings}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">{t('results.costsTotal')}</TableCell>
                  <TableCell className="text-right">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'totalCostsRent') ?? analysis.totalCostsRent}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">{t('results.netExpense')}</TableCell>
                  <TableCell className="text-right text-red-600">
                    <ConvertedAmount
                      amount={decimalValue(analysis, 'netExpenseRent') ?? analysis.netExpenseRent}
                      currency={baseCurrency}
                      inline
                    />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>

            {/* Rent Advantage */}
            {!buyAdvantage && !tied && (
              <Alert className="mt-4">
                <TrendingUp className="h-4 w-4" />
                <AlertDescription>
                  <Trans
                    t={t}
                    i18nKey="results.rentAdvantage"
                    components={{
                      savings: (
                        <ConvertedAmount
                          amount={expenseDifference.toFixed()}
                          currency={baseCurrency}
                          inline
                        />
                      ),
                    }}
                  />
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Comparison */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ArrowRight className="h-5 w-5" />
            {t('results.directComparison')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-center">
            <div>
              <p className="text-sm text-muted-foreground mb-2">
                {t('results.netWorthDifference')}
              </p>
              <p className={`text-2xl font-bold ${buyAdvantage ? 'text-primary' : 'text-warning'}`}>
                {buyAdvantage ? '+' : ''}
                <ConvertedAmount
                  amount={worthDifference.toFixed()}
                  currency={baseCurrency}
                  inline
                />
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                {tied
                  ? t('comparison.tie')
                  : t('results.inFavorOf', {
                      scenario: buyAdvantage ? t('results.buyGenitive') : t('results.rentGenitive'),
                    })}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground mb-2">{t('results.expenseDifference')}</p>
              <p
                className={`text-2xl font-bold ${expenseDifference.lt(0) ? 'text-primary' : 'text-warning'}`}
              >
                <ConvertedAmount
                  amount={expenseDifference.abs().toFixed()}
                  currency={baseCurrency}
                  inline
                />
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                {expenseDifference.abs().lt('0.005')
                  ? t('comparison.tie')
                  : t('results.savedWith', {
                      scenario: expenseDifference.lt(0)
                        ? t('results.buyGenitive')
                        : t('results.rentGenitive'),
                    })}
              </p>
            </div>
            <div>
              <p className="mb-1 flex items-center gap-1 text-sm text-muted-foreground">
                {t('results.annualProfitability')}
                <HelpTooltip text={t('results.returnMethod')} />
              </p>
              <p className="text-2xl font-bold">
                {analysis.annualProfitability === null
                  ? t('results.returnUnavailable')
                  : `${formatDecimal(analysis.annualProfitability, 2)}%`}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Conclusion */}
      <Alert className={buyAdvantage ? 'border-primary' : 'border-warning'}>
        <AlertDescription className="text-center text-lg">
          <Trans
            t={t}
            i18nKey={tied ? 'comparison.tie' : 'results.conclusionYearN'}
            values={{
              year: targetYear,
              winner: buyAdvantage ? t('results.buyGenitive') : t('results.rentGenitive'),
            }}
            components={{
              winnerAmount: (
                <ConvertedAmount
                  amount={(buyAdvantage ? netWorth : rentSavings).toFixed()}
                  currency={baseCurrency}
                  inline
                />
              ),
              loserAmount: (
                <ConvertedAmount
                  amount={(buyAdvantage ? rentSavings : netWorth).toFixed()}
                  currency={baseCurrency}
                  inline
                />
              ),
            }}
          />
        </AlertDescription>
      </Alert>
    </div>
  );
};

export default YearNAnalysisCard;
