import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ACTIVE_PROFILE, getProfile, listAircraftConfigurations, listAircraftModels, listAvailableProfiles,
  listUldTypes, loadProfileSnapshot, profileRef, resolveProfile, validateProfileSnapshot, verticalSafetyBuffer,
} from '../src/profiles/profile-registry.mjs';
import { currentProfileSession } from '../src/profiles/profile-session.mjs';
import { localProfileProvider } from '../src/profiles/local-profile-provider.mjs';
import { canonicalJson } from '../src/profiles/profile-hash.mjs';
import { AIRCRAFT_RIGHT_POINTS, contourOutline, FLAT_END } from '../src/pmc-right-contour.mjs';
import { LEGACY_ZX11, TC_MCZ_CONDITIONAL, resolveProfile as resolveResearch } from '../src/profiles/aircraft-profiles.mjs';
import { aircraftSlots } from '../src/aircraft-profile.mjs';

const active = profileRef(ACTIVE_PROFILE);

test('the provider resolves pinned revisions and keeps aircraft, ULD, and contours distinct', async () => {
  assert.equal(await loadProfileSnapshot(active), ACTIVE_PROFILE);
  const local = localProfileProvider.getProfile(active.id,active.revision);
  const session = currentProfileSession();
  if (session) {
    assert.equal(session.profile, ACTIVE_PROFILE);
    assert.notEqual(local, ACTIVE_PROFILE);
    assert.deepEqual(local, ACTIVE_PROFILE);
  } else {
    assert.equal(local, ACTIVE_PROFILE);
  }
  assert.equal(listAvailableProfiles().length,4);
  assert.equal(listAircraftConfigurations()[0].aircraftModelId,listAircraftModels()[0].id);
  assert.equal(listUldTypes()[0].id,'PMC');
  assert.equal(aircraftSlots[0].max,6000);
  assert.equal(aircraftSlots[0].h,260);
  assert.equal(getProfile(listAircraftConfigurations()[0].id,1),null);
});

test('unknown identity, wrong revisions and wrong fingerprints are rejected without fallback', async () => {
  for (const reference of [
    null, {id:active.id}, {...active,id:'missing'}, {...active,revision:2},
    {...active,revision:'1'}, {...active,hash:'0'.repeat(64)},
  ]) {
    assert.equal(resolveProfile(reference),null);
    assert.equal(await loadProfileSnapshot(reference),null);
  }
});

test('external snapshots are copied, schema- and hash-checked before freezing', async () => {
  const record = structuredClone(ACTIVE_PROFILE);
  const calls = [];
  const provider = { async getProfile(...args) { calls.push(args); return record; } };
  const loaded = await loadProfileSnapshot(active,provider);
  assert.deepEqual(loaded,ACTIVE_PROFILE);
  assert.deepEqual(calls,[[active.id,active.revision]]);
  assert.notEqual(loaded,record);
  assert.throws(()=>{ loaded.contour.points[0][1]++; },TypeError);
  assert.throws(()=>{ ACTIVE_PROFILE.contour.sourcePairsCm[0][1]++; },TypeError);
  assert.throws(()=>{ aircraftSlots[0].max++; },TypeError);
  record.contour.points[0][1] += 1;
  assert.equal(await loadProfileSnapshot(active,provider),null);
  record.frame.axes = 'X_WIDTH,Y_LENGTH,Z_UP';
  assert.equal(validateProfileSnapshot(record,active),false);
});

test('historical research projection retains its old applicability and defaults', () => {
  assert.equal(resolveResearch(),LEGACY_ZX11);
  assert.equal(resolveProfile({id:LEGACY_ZX11.id,revision:1}),null);
  assert.equal(resolveResearch({id:TC_MCZ_CONDITIONAL.id,revision:1}),TC_MCZ_CONDITIONAL);
  assert.equal(TC_MCZ_CONDITIONAL.registration,'TC-MCZ');
  assert.equal(resolveResearch({id:LEGACY_ZX11.id,revision:null}),null);
  assert.equal(getProfile('tc-mcz-a330-243f-sbs',1).contour,null);
});

test('curved source digest and canonically published profile identity match P03.1', () => {
  assert.equal(AIRCRAFT_RIGHT_POINTS,ACTIVE_PROFILE.contour.sourcePairsCm);
  assert.equal(AIRCRAFT_RIGHT_POINTS.length,500);
  const pairs = AIRCRAFT_RIGHT_POINTS.map(pair => pair.map(value => Math.round(value*100)).join(',')).join(';');
  let fnv = 0x811c9dc5;
  for (const digit of pairs) fnv = Math.imul(fnv ^ digit.charCodeAt(0),0x01000193);
  assert.equal((fnv>>>0).toString(16),'3380b24a');
  const {hash,...payload} = ACTIVE_PROFILE;
  assert.equal(createHash('sha256').update(canonicalJson(payload)).digest('hex'),hash);
  assert.equal(hash,'0c5a5f6929c77da552ee7eac6f07becfa23322a9b242cbae931d8cfdac5e9f56');
  assert.equal(FLAT_END,107.92);
  assert.deepEqual(contourOutline().map(point => point.map(cm=>Math.round(cm*100))),
    ACTIVE_PROFILE.contour.outline.map(point => point.map(mm=>Math.round(mm*10))));
  assert.deepEqual([verticalSafetyBuffer.active,verticalSafetyBuffer.proposedMm,verticalSafetyBuffer.appliedMm],[false,30,0]);
});
