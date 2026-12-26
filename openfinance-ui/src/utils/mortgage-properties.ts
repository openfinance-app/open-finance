import type { RealEstateProperty } from '@/types/realEstate';

export function eligibleMortgageProperties(properties: readonly RealEstateProperty[]) {
  return properties.filter(
    property =>
      property.isActive !== false &&
      property.acquisitionType !== 'PLANNED' &&
      !property.soldDate &&
      !property.mortgageId
  );
}
