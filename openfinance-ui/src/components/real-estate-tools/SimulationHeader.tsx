/**
 * SimulationHeader Component
 *
 * Header with save/load simulation functionality
 * Requirements: REQ-1.7.x
 */

import type { UseSimulationStorageReturn } from '@/hooks/useSimulationStorage';
import { QueryError } from '@/components/ui/QueryError';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import React from 'react';
import { Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { useTranslation } from 'react-i18next';
import type { SavedSimulation } from '@/types/realEstateTools';
import { useDateFormatter } from '@/hooks/useDateFormatter';

export interface SimulationHeaderProps {
  simulationType: SavedSimulation['metadata']['type'];
  simulationName: string;
  onNameChange: (name: string) => void;
  onSave: () => void;
  onLoad: (id: string) => void;
  onDelete: (id: string) => Promise<boolean>;
  simulations: SavedSimulation[];
  canSave: boolean;
  storage?: Pick<UseSimulationStorageReturn, 'loadError' | 'isLoading' | 'refreshSimulations'>;
}

export const SimulationHeader: React.FC<SimulationHeaderProps> = ({
  simulationType,
  simulationName,
  onNameChange,
  onSave,
  onLoad,
  onDelete,
  simulations,
  canSave,
  storage,
}) => {
  const matchingSimulations = simulations.filter(s => s.metadata.type === simulationType);
  const { t } = useTranslation('realEstate');
  const { date } = useDateFormatter();

  const options = matchingSimulations.map(({ metadata }) => ({
    value: metadata.id,
    label: metadata.name,
    keywords: [date(metadata.updatedAt)],
    content: (
      <span className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
        <span>{metadata.name}</span>
        <span className="text-xs text-text-secondary">{date(metadata.updatedAt)}</span>
      </span>
    ),
  }));
  const [deleting, setDeleting] = React.useState<SavedSimulation | null>(null);
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const handleDelete = async () => {
    if (!deleting || pending) return;
    setPending(true);
    setFailed(false);
    try {
      if (await onDelete(deleting.metadata.id)) setDeleting(null);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <Card className="@container min-w-0 p-4">
      {storage?.loadError && (
        <div className="mb-3">
          <QueryError
            message={storage.loadError}
            onRetry={storage.refreshSimulations}
            retrying={storage.isLoading}
          />
        </div>
      )}
      <div className="grid items-center gap-3 @2xl:grid-cols-2">
        {/* Save Section */}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <Input
            aria-label={t('comparator.simulationName')}
            placeholder={t('comparator.simulationName')}
            value={simulationName}
            onChange={e => onNameChange(e.target.value)}
            maxLength={100}
          />
          <Button
            onClick={onSave}
            disabled={!canSave || storage?.isLoading}
            variant="secondary"
            className="w-11 gap-2 px-0 @sm:w-auto @sm:px-4"
            aria-label={t('comparator.save')}
          >
            <Save className="size-4" aria-hidden="true" />
            <span className="hidden @sm:inline">{t('comparator.save')}</span>
          </Button>
        </div>

        {/* Load Section */}
        <div className="flex min-w-0 items-center gap-2">
          <SearchableSelect
            options={options}
            onValueChange={onLoad}
            aria-label={t('comparator.loadSimulation')}
            placeholder={storage?.isLoading ? t('common:loading') : t('comparator.loadSimulation')}
            disabled={storage?.isLoading || (!!storage?.loadError && !options.length)}
            emptyText={t('comparator.noSimulationsSaved')}
            className="min-w-0 flex-1 gap-1"
          />

          {matchingSimulations.length > 0 && (
            <SearchableSelect
              options={options}
              disabled={storage?.isLoading}
              onValueChange={id => {
                setFailed(false);
                setDeleting(matchingSimulations.find(s => s.metadata.id === id) ?? null);
              }}
              aria-label={t('comparator.delete')}
              placeholder={t('comparator.delete')}
              placeholderContent={
                <span className="flex items-center gap-2">
                  <Trash2 className="size-4" aria-hidden />
                  <span className="hidden @sm:inline">{t('comparator.delete')}</span>
                </span>
              }
              className="w-auto shrink-0 gap-1 px-2 @sm:gap-2 @sm:px-3"
            />
          )}
        </div>
      </div>
      <ConfirmationDialog
        open={!!deleting}
        onOpenChange={open => {
          if (!open) setDeleting(null);
        }}
        title={t('comparator.delete')}
        description={t('comparator.confirmDelete', { name: deleting?.metadata.name })}
        onConfirm={handleDelete}
        confirmText={t('common:delete')}
        loading={pending}
        error={failed ? t('common:errors.deleteFailed') : null}
      />
    </Card>
  );
};

export default SimulationHeader;
