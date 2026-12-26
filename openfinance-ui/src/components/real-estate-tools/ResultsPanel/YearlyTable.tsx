import { decimalValue } from '@/utils/exact-decimal';
import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import { useTranslation } from 'react-i18next';
import type { BuyRentResults } from '@/types/realEstateTools';
import { useAuthContext } from '@/context/AuthContext';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';

export interface YearlyTableProps {
  results: BuyRentResults;
}

export const YearlyTable: React.FC<YearlyTableProps> = ({ results }) => {
  const { baseCurrency } = useAuthContext();
  const { t } = useTranslation('realEstate');
  const [expandedYears, setExpandedYears] = useState<Set<number>>(new Set());

  const toggleYear = (year: number) => {
    const newExpanded = new Set(expandedYears);
    if (newExpanded.has(year)) {
      newExpanded.delete(year);
    } else {
      newExpanded.add(year);
    }
    setExpandedYears(newExpanded);
  };

  const isPriceAboveMinimum = (propertyValue: number, minimumPrice: number) => {
    return minimumPrice > propertyValue;
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{t('yearlyTable.title')}</CardTitle>
        <div className="text-sm text-muted-foreground">
          {t('yearlyTable.yearsCount', { count: results.years.length })}
        </div>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">{t('yearlyTable.year')}</TableHead>
                <TableHead className="text-right">{t('yearlyTable.buyCost')}</TableHead>
                <TableHead className="text-right">{t('yearlyTable.buyCumulative')}</TableHead>
                <TableHead className="text-right">{t('yearlyTable.propertyValue')}</TableHead>
                <TableHead className="text-right">{t('yearlyTable.remainingCapital')}</TableHead>
                <TableHead className="text-right">{t('yearlyTable.minResalePrice')}</TableHead>
                <TableHead className="text-right">{t('yearlyTable.rentCost')}</TableHead>
                <TableHead className="text-right">{t('yearlyTable.rentCumulative')}</TableHead>
                <TableHead className="text-right">{t('yearlyTable.savings')}</TableHead>
                <TableHead className="text-right">{t('results.buySavings')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.years.map(year => {
                const isExpanded = expandedYears.has(year.year);
                const showWarning = isPriceAboveMinimum(
                  year.buy.propertyValue,
                  year.buy.minimumResalePrice
                );

                return (
                  <React.Fragment key={year.year}>
                    <TableRow
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => toggleYear(year.year)}
                    >
                      <TableCell className="font-medium">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="-ml-2 gap-1 px-2"
                          aria-label={`${t('yearlyTable.year')} ${year.year}`}
                          aria-expanded={isExpanded}
                          onClick={event => {
                            event.stopPropagation();
                            toggleYear(year.year);
                          }}
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                          {year.year}
                        </Button>
                      </TableCell>
                      <TableCell className="text-right">
                        <ConvertedAmount
                          amount={decimalValue(year.buy, 'annualCost') ?? year.buy.annualCost}
                          currency={baseCurrency}
                          inline
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <ConvertedAmount
                          amount={
                            decimalValue(year.buy, 'cumulativeCost') ?? year.buy.cumulativeCost
                          }
                          currency={baseCurrency}
                          inline
                        />
                      </TableCell>
                      <TableCell className="text-right text-success">
                        <ConvertedAmount
                          amount={decimalValue(year.buy, 'propertyValue') ?? year.buy.propertyValue}
                          currency={baseCurrency}
                          inline
                        />
                      </TableCell>
                      <TableCell className="text-right text-error">
                        <ConvertedAmount
                          amount={
                            decimalValue(year.buy, 'remainingCapital') ?? year.buy.remainingCapital
                          }
                          currency={baseCurrency}
                          inline
                        />
                      </TableCell>
                      <TableCell
                        className={
                          showWarning ? 'text-right text-error font-semibold' : 'text-right'
                        }
                      >
                        <ConvertedAmount
                          amount={
                            decimalValue(year.buy, 'minimumResalePrice') ??
                            year.buy.minimumResalePrice
                          }
                          currency={baseCurrency}
                          inline
                        />
                        {showWarning && ' ⚠️'}
                      </TableCell>
                      <TableCell className="text-right">
                        <ConvertedAmount
                          amount={decimalValue(year.rent, 'annualCost') ?? year.rent.annualCost}
                          currency={baseCurrency}
                          inline
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <ConvertedAmount
                          amount={
                            decimalValue(year.rent, 'cumulativeCost') ?? year.rent.cumulativeCost
                          }
                          currency={baseCurrency}
                          inline
                        />
                      </TableCell>
                      <TableCell className="text-right text-success">
                        <ConvertedAmount
                          amount={decimalValue(year.rent, 'savings') ?? year.rent.savings}
                          currency={baseCurrency}
                          inline
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <ConvertedAmount
                          amount={decimalValue(year.buy, 'savings') ?? year.buy.savings ?? 0}
                          currency={baseCurrency}
                          inline
                        />
                      </TableCell>
                    </TableRow>

                    {isExpanded && (
                      <TableRow>
                        <TableCell colSpan={10} className="bg-muted/30 p-4">
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                            <div>
                              <p className="font-medium text-muted-foreground">
                                {t('yearlyTable.buyDetails')}
                              </p>
                              <ul className="mt-2 space-y-1">
                                <li>
                                  {t('yearlyTable.mortgage')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      decimalValue(year.buy.details, 'mortgage') ??
                                      year.buy.details.mortgage
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li>
                                  {t('yearlyTable.insurance')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      decimalValue(year.buy.details, 'insurance') ??
                                      year.buy.details.insurance
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li>
                                  {t('yearlyTable.propertyTax')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      decimalValue(year.buy.details, 'propertyTax') ??
                                      year.buy.details.propertyTax
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li>
                                  {t('yearlyTable.coOwnershipCharges')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      decimalValue(year.buy.details, 'coOwnershipCharges') ??
                                      year.buy.details.coOwnershipCharges
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li>
                                  {t('yearlyTable.maintenance')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      decimalValue(year.buy.details, 'maintenance') ??
                                      year.buy.details.maintenance
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                              </ul>
                            </div>
                            <div>
                              <p className="font-medium text-muted-foreground">
                                {t('yearlyTable.netWorth')}
                              </p>
                              <ul className="mt-2 space-y-1">
                                <li>
                                  {t('yearlyTable.value')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      decimalValue(year.buy, 'propertyValue') ??
                                      year.buy.propertyValue
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li>
                                  {t('yearlyTable.capitalDue')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      decimalValue(year.buy, 'remainingCapital') ??
                                      year.buy.remainingCapital
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li className="font-semibold">
                                  {t('yearlyTable.net')}:{' '}
                                  <ConvertedAmount
                                    amount={year.buy.propertyValue - year.buy.remainingCapital}
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                              </ul>
                            </div>
                            <div>
                              <p className="font-medium text-muted-foreground">
                                {t('yearlyTable.rentDetails')}
                              </p>
                              <ul className="mt-2 space-y-1">
                                <li>
                                  {t('yearlyTable.rent')}:{' '}
                                  <ConvertedAmount
                                    amount={year.rent.annualCost * 0.8}
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li>
                                  {t('yearlyTable.charges')}:{' '}
                                  <ConvertedAmount
                                    amount={year.rent.annualCost * 0.2}
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li>
                                  {t('yearlyTable.total')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      decimalValue(year.rent, 'annualCost') ?? year.rent.annualCost
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                              </ul>
                            </div>
                            <div>
                              <p className="font-medium text-muted-foreground">
                                {t('yearlyTable.comparison')}
                              </p>
                              <ul className="mt-2 space-y-1">
                                <li>
                                  {t('yearlyTable.difference')}:{' '}
                                  <ConvertedAmount
                                    amount={
                                      year.buy.propertyValue -
                                      year.buy.remainingCapital -
                                      year.rent.savings
                                    }
                                    currency={baseCurrency}
                                    inline
                                  />
                                </li>
                                <li>
                                  {t('yearlyTable.advantage')}:{' '}
                                  {year.buy.propertyValue - year.buy.remainingCapital >
                                  year.rent.savings
                                    ? t('results.buyGenitive')
                                    : t('results.rentGenitive')}
                                </li>
                              </ul>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button
            variant="outline"
            onClick={() => setExpandedYears(new Set(results.years.map(y => y.year)))}
          >
            {t('yearlyTable.expandAll')}
          </Button>
          <Button variant="outline" onClick={() => setExpandedYears(new Set())}>
            {t('yearlyTable.collapseAll')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

export default YearlyTable;
