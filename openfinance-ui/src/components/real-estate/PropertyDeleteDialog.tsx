import { OwnershipRemovalDialog } from '@/components/ownership/OwnershipRemovalDialog';
import { useDeleteProperty } from '@/hooks/useRealEstate';
import type { RealEstateProperty } from '@/types/realEstate';

interface PropertyDeleteDialogProps {
  property: RealEstateProperty;
  onCancel: () => void;
  onDeleted: () => void;
  undoPurchase?: boolean;
}

export function PropertyDeleteDialog({
  property,
  onCancel,
  onDeleted,
  undoPurchase,
}: PropertyDeleteDialogProps) {
  const deletion = useDeleteProperty();
  return (
    <OwnershipRemovalDialog
      resource="real-estate"
      item={property}
      onCancel={onCancel}
      onComplete={onDeleted}
      onDelete={id => deletion.mutateAsync(id)}
      undoPurchase={undoPurchase}
    />
  );
}
