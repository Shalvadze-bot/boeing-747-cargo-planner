// Anonymous, dimension-only study. These are new boxes with no operator
// declarations. This file never reads a project, saved manifest or profile.
const examples=[
  ['a','Mavi kutu',100,70,60,8,25,'#4bb5f7'],
  ['b','Turuncu kutu',80,50,45,10,15,'#fb9a57'],
  ['c','Mor kutu',90,65,180,2,90,'#a98bf5'],
];

// Only unmarked inputs in this offline exercise can take hypothetical faces.
// Explicit prohibitions, per-piece rules and numerical limits are not relaxed.
export function newBox(input) {
  return {...structuredClone(input),
    allowRotation:input.allowRotation ?? true,
    orientationMode:input.orientationMode ?? 'all',
    stackable:input.maxStackLoadKg===0 ? false : (input.stackable ?? true),
  };
}

export function example() {
  return examples.map(([id,name,length,width,height,quantity,weight,color])=>
    newBox({id,name,length,width,height,quantity,weight,color}));
}
