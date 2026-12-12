import { localProfileProvider } from './local-profile-provider.mjs';
import { freezeProfileData, isProfileReference, validateProfileSnapshot } from './profile-snapshot.mjs';

export { profileRef, validateProfileSnapshot } from './profile-snapshot.mjs';

/**
 * @typedef {import('../engineering/contracts.mjs').GeometryProfileReference} GeometryProfileReference
 * @typedef {import('../engineering/contracts.mjs').ContourProfile} ContourProfile
 * @typedef {{getProfile: (id: string, revision: number) => ContourProfile|null|Promise<ContourProfile|null>}} ProfileProvider
 */

const catalog = localProfileProvider.getCatalog();
export const listAircraftModels = () => catalog.aircraftModels;
export const listAircraftConfigurations = () => catalog.aircraftConfigurations;
export const listUldTypes = () => catalog.uldTypes;
export const PROFILES = localProfileProvider.listProfiles();
export const listAvailableProfiles = () => PROFILES;
export const GEOMETRY_PROFILES = catalog.researchEvidence;
export const [LEGACY_ZX11, TC_MCZ_RECORDED, TC_MCZ_CONDITIONAL] = GEOMETRY_PROFILES;

export function getProfile(id, revision = 1) {
  return localProfileProvider.getProfile(id,revision);
}
export const ACTIVE_PROFILE = getProfile('a330f-curved-v36',1);

/** @param {GeometryProfileReference} reference */
export function resolveProfile(reference) {
  if (!isProfileReference(reference)) return null;
  const snapshot = getProfile(reference.id,reference.revision);
  return snapshot?.hash === reference.hash ? snapshot : null;
}

export function resolveResearchProfile(reference) {
  const known = getProfile(reference?.id,reference?.revision ?? null);
  return known?.sourceData ? GEOMETRY_PROFILES.find(source => source.id === known.id && source.revision === known.revision) ?? null : null;
}

/**
 * Load once before calculation. An external provider supplies a JSON snapshot
 * of the requested revision. A missing or invalid revision resolves to null.
 * Provider transport errors are propagated to the caller.
 * @param {GeometryProfileReference} reference
 * @param {ProfileProvider} provider
 */
export async function loadProfileSnapshot(reference, provider = localProfileProvider) {
  if (provider === localProfileProvider) return resolveProfile(reference);
  if (!isProfileReference(reference)) return null;
  const pinned = {id:reference.id,revision:reference.revision,hash:reference.hash};
  const record = await provider.getProfile(pinned.id,pinned.revision);
  if (!record) return null;
  let snapshot;
  try {
    snapshot = structuredClone(record);
  } catch (error) {
    if (error.name === 'DataCloneError') return null;
    throw error;
  }
  return validateProfileSnapshot(snapshot,pinned) ? freezeProfileData(snapshot) : null;
}

const [aircraft] = listAircraftModels();
const [configuration] = listAircraftConfigurations();
export const AIRCRAFT_MODEL = aircraft.id;
export const AIRCRAFT_LENGTH = aircraft.lengthM;
export const AIRCRAFT_WIDTH = aircraft.widthM;
export const AIRCRAFT_SPAN = aircraft.spanM;
export const AIRBUS_LAYOUT_SOURCE = configuration.source;
export const aircraftSlots = catalog.aircraftPositions[configuration.id];
export const slotLabel = id => aircraftSlots.find(slot => slot.id === id)?.label ?? id;
export const PMC_DECK_MM = listUldTypes()[0].deck;
export const SCHEMATIC_AIRCRAFT_RULES = catalog.engineeringRules.schematicAircraft;
export const verticalSafetyBuffer = catalog.engineeringRules.verticalSafetyBuffer;
