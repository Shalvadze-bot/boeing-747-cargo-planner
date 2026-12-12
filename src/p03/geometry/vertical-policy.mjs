import { verticalSafetyBuffer } from '../../profiles/profile-registry.mjs';
export { verticalSafetyBuffer };
// The model frame compares the two simulated surfaces directly. A future
// approved policy must identify both datums and provide a new policy version.
export function simulatedTop(box){return box.z+box.h+verticalSafetyBuffer.appliedMm;}
