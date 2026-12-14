/**
 * SimulationHeader Component
 *
 * Header with save/load simulation functionality
 * Requirements: REQ-1.7.x
 */

import React from 'react';
import { Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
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
}) => {
  const matchingSimulations = simulations.filter(s => s.metadata.type === simulationType);
  const { t } = useTranslation('realEstate');
  const { date } = useDateFormatter();

  const handleDelete = async (id: string, name: string) => {
    if (confirm(t('comparator.confirmDelete', { name }))) {
      await onDelete(id);
    }
  };

  return (
    <Card className="@container min-w-0 p-4">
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
            disabled={!canSave}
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
          <Select value="" onValueChange={onLoad}>
            <SelectTrigger
              aria-label={t('comparator.loadSimulation')}
              className="min-w-0 flex-1 gap-1 [&>span]:truncate [&>svg]:shrink-0"
            >
              <SelectValue placeholder={t('comparator.loadSimulation')} />
            </SelectTrigger>
            <SelectContent>
              {matchingSimulations.length === 0 ? (
                <div className="px-2 py-3 text-sm text-muted-foreground">
                  {t('comparator.noSimulationsSaved')}
                </div>
              ) : (
                matchingSimulations.map(sim => (
                  <SelectItem key={sim.metadata.id} value={sim.metadata.id}>
                    <div className="flex items-center justify-between w-full">
                      <span>{sim.metadata.name}</span>
                      <span className="text-xs text-muted-foreground ml-2">
                        {date(sim.metadata.updatedAt)}
                      </span>
                    </div>
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>

          {matchingSimulations.length > 0 && (
            <Select
              value=""
              onValueChange={id => {
                const sim = matchingSimulations.find(s => s.metadata.id === id);
                if (sim) handleDelete(id, sim.metadata.name);
              }}
            >
              <SelectTrigger
                aria-label={t('comparator.delete')}
                className="w-auto shrink-0 gap-1 px-2 @sm:gap-2 @sm:px-3"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                <span className="hidden @sm:inline">{t('comparator.delete')}</span>
              </SelectTrigger>
              <SelectContent>
                {matchingSimulations.map(sim => (
                  <SelectItem key={sim.metadata.id} value={sim.metadata.id}>
                    {sim.metadata.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
    </Card>
  );
};

export default SimulationHeader;
