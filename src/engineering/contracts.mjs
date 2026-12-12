// Read-only contracts for existing payloads. Compatibility paths keep their
// wire units; conversion belongs to geometry/coordinates and p03/adapters.

/** @typedef {{id:string,lengthM:number,widthM:number,spanM:number}} AircraftModel */
/** @typedef {{id:string,revision:number,aircraftModelId:string,registrationApplicability:'UNKNOWN',scope:'SCHEMATIC_SIMULATION',source:string,operationalApproved:false}} AircraftConfiguration */
/** @typedef {{id:string,dimensionsInches:{width:number,length:number},deck:{nominal:{width:number,length:number},edge:number,usable:{width:number,length:number}}}} UldDefinition */
/** @typedef {'PASS'|'FAIL'|'UNKNOWN'|'NOT_APPLICABLE'} ValidationStatus */
/** @typedef {{id:string,revision:number,hash:string}} GeometryProfileReference */
/** @typedef {{id:string,revision:number,hash:string,schemaVersion:1,units:'mm',scope:'SIMULATION',operationalApproved:false,operationalApplicability:'UNKNOWN',frame:object,deck:object,contour:object|null,longitudinal:object,sources:object[],limitations:string[]}} ContourProfile */
/** @typedef {{standardPmcEdge:{appliedMm:number,scope:'ALL_HEIGHTS'},verticalSafetyBuffer:{active:false,proposedMm:number,appliedMm:0},schematicAircraft:{total:number,zone:number,centerMin:number,centerMax:number,sideMax:number}}} EngineeringRuleSet */
/** @typedef {{id:string,length:number,width:number,height:number,quantity:number,weight?:number|null,stackable?:boolean,allowRotation?:boolean,orientationMode?:string,pieceOrientations?:Record<number,string>}} CargoRowCm */
/** @typedef {CargoRowCm[]} CargoManifest */
/** @typedef {{id:string,rowId:string,x:number,y:number,z:number,w:number,l:number,h:number,palletIndex:number,localY?:number,supportIds?:string[]}} CargoPlacement */
/** @typedef {{placements:CargoPlacement[],pallets:object[],unplaced:object[],held?:object[],config:object,summary:object,geometryProfile?:GeometryProfileReference}} PalletPlan */
/** @typedef {{validatorVersion:string,profileId:string|null,profileRevision:number|null,profileHash:string|null,simulationGeometryStatus:ValidationStatus,operationalApproved:false,completeness:string,checks:object[],placementReports:object[]}} ValidationReport */
/** @typedef {{targetPositionId:string,rotationDegrees:0|180,actualPhysicalRotationPermission:'UNKNOWN',placements:object[],signedMargin:number|null}} AircraftAssignment */

export {};
