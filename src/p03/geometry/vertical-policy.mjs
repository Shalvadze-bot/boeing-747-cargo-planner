export const verticalSafetyBuffer=Object.freeze({active:false,proposedMm:30,appliedMm:0,frame:'CARGO_SUPPORT',status:'PENDING_APPROVAL',physicalCargoSupportOffsetMm:null,drawingDatumMm:null});
// The model frame compares the two simulated surfaces directly. A future
// approved policy must identify both datums and provide a new policy version.
export function simulatedTop(box){return box.z+box.h+verticalSafetyBuffer.appliedMm;}
