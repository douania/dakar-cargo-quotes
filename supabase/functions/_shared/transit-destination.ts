/** Pays de transit détecté dans une destination. Déplacé tel quel de `quotation-engine` (lot 2.2 bis, F10) pour être partagé. */
export const TRANSIT_COUNTRIES = ['MALI', 'MAURITANIE', 'GUINEE', 'BURKINA', 'NIGER', 'GAMBIE'];

// Mali cities for detection
const MALI_CITIES = [
  'BAMAKO', 'SIKASSO', 'KAYES', 'KATI', 'KOULIKORO', 'SIRAKORO', 'TIAKADOUGOU',
  'SEGOU', 'SÉGOU', 'MOPTI', 'GAO', 'TOMBOUCTOU', 'TIMBUKTU', 'KIDAL', 
  'KOUTIALA', 'NIONO', 'DJENNE', 'DJENNÉ', 'KENIEBA', 'KÉNIÉBA', 'KITA'
];

export function detectTransitCountry(destination: string): string | null {
  const destUpper = destination.toUpperCase();
  for (const country of TRANSIT_COUNTRIES) {
    if (destUpper.includes(country)) {
      return country;
    }
  }
  // Check Mali cities specifically
  for (const city of MALI_CITIES) {
    if (destUpper.includes(city)) {
      return 'MALI';
    }
  }
  return null;
}
