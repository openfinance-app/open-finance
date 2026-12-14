import { useState } from 'react';
import { Rss, ExternalLink, RefreshCw, AlertCircle, Newspaper, X } from 'lucide-react';
import { useFinanceNews, type RssFeedItem } from '@/hooks/useRssFeed';
import { Card, CardAction, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { formatDistanceToNow, type Locale } from 'date-fns';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { fr, enUS } from 'date-fns/locale';
import { useTranslation } from 'react-i18next';
import DOMPurify from 'dompurify';

interface FeedItemProps {
  item: RssFeedItem;
  onClick: () => void;
  onDiscard: (link: string) => void;
}

function publicationDate(
  value: string | undefined,
  locale: Locale,
  fallback: string,
  formatDate: (date: Date) => string
): string {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return fallback;
  return Date.now() - date.getTime() <= 7 * 24 * 60 * 60 * 1000
    ? formatDistanceToNow(date, { addSuffix: true, locale })
    : formatDate(date);
}

function FeedItem({ item, onClick, onDiscard }: FeedItemProps) {
  const { date } = useDateFormatter();
  const { t, i18n } = useTranslation('dashboard');
  const dateLocale = i18n.language === 'fr' ? fr : enUS;

  // Sometimes RSS feeds contain HTML entities in titles
  const cleanTitle = DOMPurify.sanitize(item.title, { ALLOWED_TAGS: [] });

  return (
    <div className="@container relative rounded-lg border border-border bg-surface-elevated p-3 transition-colors hover:bg-surface-elevated/70">
      <div className="flex items-start gap-3">
        <Newspaper
          className="mt-0.5 hidden size-5 shrink-0 text-primary @xs:block"
          aria-hidden="true"
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2 mb-1">
            <h4 className="text-sm font-semibold text-text-primary leading-tight flex-1 min-w-0">
              <CardAction onClick={onClick} aria-haspopup="dialog">
                <span className="line-clamp-2">{cleanTitle || item.source}</span>
              </CardAction>
            </h4>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                if (item.link) {
                  onDiscard(item.link);
                }
              }}
              className="relative z-10 -mr-1 text-text-secondary hover:text-error"
              aria-label={t('cards.rssFeed.discard')}
              title={t('cards.rssFeed.discard')}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className="max-w-full shrink-0 text-xs text-text-muted">
              {publicationDate(item.pubDate, dateLocale, t('cards.rssFeed.recently'), date)}
            </span>
            <Badge
              variant="info"
              size="sm"
              className="min-w-0 max-w-full opacity-70 text-[10px] uppercase"
              title={item.source}
            >
              <span className="truncate">{item.source}</span>
            </Badge>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function RssFeedCard() {
  const { date } = useDateFormatter();
  const { t, i18n } = useTranslation('dashboard');
  const dateLocale = i18n.language === 'fr' ? fr : enUS;
  const { data: feeds, isLoading, error, refetch, isFetching } = useFinanceNews(i18n.language);
  const [selectedItem, setSelectedItem] = useState<RssFeedItem | null>(null);
  const [discardedLinks, setDiscardedLinks] = useState<string[]>([]);

  const handleRetry = () => {
    refetch();
  };

  const handleDiscard = (link: string) => {
    setDiscardedLinks(prev => [...prev, link]);
  };

  // Loading state
  if (isLoading) {
    return (
      <Card className="h-full flex flex-col">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Rss className="h-5 w-5 text-primary" />
              {t('cards.rssFeed.title')}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto scrollbar-thin min-h-0 pr-2">
          <div className="space-y-3">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="animate-pulse">
                <div className="h-20 bg-surface-elevated rounded-lg"></div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  // Error state
  if (error) {
    return (
      <Card className="h-full flex flex-col">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Rss className="h-5 w-5 text-primary" />
              {t('cards.rssFeed.title')}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto scrollbar-thin min-h-0 pr-2">
          <div className="text-center py-8">
            <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-3" />
            <p className="text-red-500 font-semibold mb-2">{t('cards.rssFeed.loadError')}</p>
            <p className="text-text-secondary text-sm mb-4">
              {error instanceof Error ? error.message : t('errors.unexpected')}
            </p>
            <Button onClick={handleRetry} variant="secondary" size="sm">
              <RefreshCw className="h-4 w-4 mr-2" />
              {t('insightsCard.retry')}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Empty state
  if (!feeds || feeds.length === 0) {
    return (
      <Card className="h-full flex flex-col">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Rss className="h-5 w-5 text-primary" />
              {t('cards.rssFeed.title')}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto scrollbar-thin min-h-0 pr-2">
          <div className="text-center py-8">
            <Newspaper className="h-12 w-12 text-text-muted mx-auto mb-3" />
            <p className="text-text-secondary text-sm mb-2">{t('cards.rssFeed.empty')}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Filter out discarded links and aggregate top 5 per source
  const filteredFeeds = feeds.filter(item => item.link && !discardedLinks.includes(item.link));
  const sourceCount = new Map<string, number>();
  const displayedFeeds: RssFeedItem[] = [];

  for (const feed of filteredFeeds) {
    const source = feed.source || t('cards.rssFeed.unknownSource');
    const count = sourceCount.get(source) ?? 0;
    if (count < 5) {
      displayedFeeds.push(feed);
      sourceCount.set(source, count + 1);
    }
  }

  return (
    <Card className="h-full flex flex-col">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Rss className="h-5 w-5 shrink-0 text-primary" />
            <CardTitle className="min-w-0 break-words">{t('cards.rssFeed.title')}</CardTitle>
            <HelpTooltip text={t('cards.rssFeed.rssTooltip')} side="right" className="shrink-0" />
          </div>
          <Button
            onClick={handleRetry}
            disabled={isFetching}
            aria-busy={isFetching}
            aria-label={t('insightsCard.refresh')}
            title={t('insightsCard.refresh')}
            variant="ghost"
            size="icon-sm"
            className="text-text-secondary hover:text-text-primary"
          >
            <RefreshCw
              className={`h-4 w-4 ${isFetching ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden="true"
            />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex-1 overflow-y-auto scrollbar-thin min-h-0 pr-2">
        <div className="space-y-3">
          {displayedFeeds.length > 0 ? (
            displayedFeeds.map((item, idx) => (
              <FeedItem
                key={idx}
                item={item}
                onClick={() => setSelectedItem(item)}
                onDiscard={handleDiscard}
              />
            ))
          ) : (
            <div className="text-center py-8">
              <p className="text-text-secondary text-sm">{t('cards.rssFeed.allDiscarded')}</p>
            </div>
          )}
        </div>
      </CardContent>

      <Dialog open={!!selectedItem} onOpenChange={open => !open && setSelectedItem(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex flex-row items-start gap-3 pr-6">
              <div className="flex-shrink-0 mt-0.5">
                <Newspaper className="h-5 w-5 text-primary" />
              </div>
              <div
                className="flex-1 min-w-0 break-words leading-tight mt-0.5"
                dangerouslySetInnerHTML={{
                  __html: DOMPurify.sanitize(selectedItem?.title || '', { ALLOWED_TAGS: [] }),
                }}
              ></div>
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <div
              className="text-sm text-text-secondary leading-relaxed prose prose-sm dark:prose-invert max-w-none"
              dangerouslySetInnerHTML={{
                __html: DOMPurify.sanitize(selectedItem?.description || ''),
              }}
            />
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 mt-4 pt-4 border-t border-border">
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
              {selectedItem?.source && (
                <Badge
                  variant="outline"
                  size="sm"
                  className="min-w-0 max-w-full"
                  title={selectedItem.source}
                >
                  <span className="truncate">{selectedItem.source}</span>
                </Badge>
              )}
              <span className="max-w-full shrink-0 text-xs text-text-muted">
                {publicationDate(
                  selectedItem?.pubDate,
                  dateLocale,
                  t('cards.rssFeed.recently'),
                  date
                )}
              </span>
            </div>

            {selectedItem?.link && (
              <a
                href={selectedItem.link}
                target="_blank"
                rel="noopener noreferrer"
                className="text-link flex shrink-0 items-center gap-1.5 text-sm font-medium"
              >
                {t('cards.rssFeed.readArticle')}
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
