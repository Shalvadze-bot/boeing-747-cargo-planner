import { localProfileSnapshots, localResearchProfiles } from './local/profile-data.mjs';
import { PMC_DECK_MM, PMC_ULD_ID } from './local/pmc-definition.mjs';
import { AIRCRAFT_MODEL_DEFINITION, SCHEMATIC_AIRCRAFT_CONFIGURATION, aircraftSlots, SCHEMATIC_POSITION_LIMITS,
  SCHEMATIC_AIRCRAFT_RULES } from './local/schematic-aircraft.mjs';
import { verticalSafetyBuffer } from './local/engineering-rules.mjs';
import { freezeProfileData, validateProfileSnapshot } from './profile-snapshot.mjs';

// These are published identities from the P03.1 baseline. Changes to the
// serialized payload must introduce a new revision, including research data.
const publishedHashes = {
  'a330f-curved-v36': {1:'0c5a5f6929c77da552ee7eac6f07becfa23322a9b242cbae931d8cfdac5e9f56'},
  'legacy-zx11': {1:'4ab29071531459874a659b934ab2f7e43d85a5cf0898003ff764a309bbf465d2'},
  'tc-mcz-a330-243f-sbs': {1:'b2718af834ec114a07682e73ae277cd180a8bd2f0ae5d8126e357ae14515c55d'},
  'tc-mcz-a330-243f-sbs-conditional': {1:'302c61c52040d8b50bfeb7840f48cb30e0f90647372a3a8f8e940f959f4d21a0'},
};
for (const snapshot of localProfileSnapshots) {
  const {id,revision} = snapshot;
  if (!validateProfileSnapshot(snapshot,{id,revision,hash:publishedHashes[id]?.[revision]})) {
    throw new Error('Invalid local technical profile revision: '+id+'@'+revision);
  }
}

const catalog = freezeProfileData({
  aircraftModels:[AIRCRAFT_MODEL_DEFINITION],
  aircraftConfigurations:[SCHEMATIC_AIRCRAFT_CONFIGURATION],
  uldTypes:[{id:PMC_ULD_ID,dimensionsInches:{width:96,length:125},deck:PMC_DECK_MM}],
  aircraftPositions:{[SCHEMATIC_AIRCRAFT_CONFIGURATION.id]:aircraftSlots},
  simulationPositionLimits:{[SCHEMATIC_AIRCRAFT_CONFIGURATION.id]:SCHEMATIC_POSITION_LIMITS},
  engineeringRules:{standardPmcEdge:{appliedMm:PMC_DECK_MM.edge,scope:'ALL_HEIGHTS'},
    verticalSafetyBuffer, schematicAircraft:SCHEMATIC_AIRCRAFT_RULES},
  researchEvidence:localResearchProfiles,
});

/** @type {import('./profile-registry.mjs').ProfileProvider} */
export const localProfileProvider = Object.freeze({
  getCatalog: () => catalog,
  listProfiles: () => localProfileSnapshots,
  getProfile(id, revision) {
    return localProfileSnapshots.find(profile => profile.id === id && profile.revision === revision) ?? null;
  },
});
