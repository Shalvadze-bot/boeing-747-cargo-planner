import {slots, PROFILE, fit, stats, violations} from './engine.mjs';

// Search only the incoming batch. Every existing assignment (not just locks)
// is immutable, and an empty locked position remains reserved.
const BEAM_PER_COUNT = 64;
const balanced = s => !s.weight || (s.center >= PROFILE.centerMin && s.center <= PROFILE.centerMax && s.side <= PROFILE.sideMax);
const distance = s => Math.abs(s.center - .5) + s.side;
const rank = (a,b) => distance(a.stats)-distance(b.stats) || b.stats.weight-a.stats.weight;

export function balanceIncomingPallets({cargo,plan,locked=[],added}) {
  if (violations(plan,cargo,false).length) throw new Error('Mevcut yerleşim doğrulanamadı; aktarım yapılmadı ve önceki plan korundu.');
  const occupied = new Set(Object.values(plan));
  const incoming = new Set();
  for (const item of added) {
    if (occupied.has(item.id) || incoming.has(item.id) || cargo.filter(c=>c.id===item.id).length!==1 ||
        !Number.isFinite(item.weight) || item.weight<=0) throw new Error('Aktarılacak palet kimliği veya brüt ağırlığı geçersiz.');
    incoming.add(item.id);
  }
  const available = slots.filter(s=>!plan[s.id]&&!locked.includes(s.id));
  // Independent geometry is checked once per candidate, and again for the
  // final plan. No geometry permission, rotation or source content is changed.
  const candidates = new Map(added.map(item=>[item.id,available.filter(s=>fit(item,s))]));
  const queue = [...added].sort((a,b)=>candidates.get(a.id).length-candidates.get(b.id).length || b.weight-a.weight || a.id.localeCompare(b.id));
  const baseStats = stats(plan,cargo);
  let beam = [{plan:{...plan},stats:baseStats,count:0}];
  let best = balanced(baseStats)?beam[0]:null;
  for (const item of queue) {
    const groups = new Map();
    const keep = node => {
      const group=groups.get(node.count)||[]; group.push(node); groups.set(node.count,group);
      if (balanced(node.stats) && (!best || node.count>best.count || (node.count===best.count&&rank(node,best)<0))) best=node;
    };
    for (const node of beam) {
      keep(node); // A skipped pallet stays in the cargo/waiting list.
      for (const slot of candidates.get(item.id)) {
        if (node.plan[slot.id]) continue;
        const old=node.stats, weight=old.weight+item.weight;
        if (weight>PROFILE.total || old.zones[slot.zone]+item.weight>PROFILE.zone) continue;
        const left=old.left+(slot.side===null?item.weight/2:slot.side===0?item.weight:0);
        const right=old.right+(slot.side===null?item.weight/2:slot.side===1?item.weight:0);
        const nextStats={...old,weight,left,right,center:(old.center*old.weight+slot.x*item.weight)/weight,
          side:Math.abs(left-right)/weight,zones:{...old.zones,[slot.zone]:old.zones[slot.zone]+item.weight},count:old.count+1};
        keep({plan:{...node.plan,[slot.id]:item.id},stats:nextStats,count:node.count+1});
      }
    }
    // Keep a separate bounded beam for each count: a full but unbalanced
    // prefix must not crowd out a smaller prefix that later balances.
    beam=[...groups.values()].flatMap(group=>group.sort(rank).slice(0,BEAM_PER_COUNT));
  }
  const nextPlan=best?best.plan:{...plan};
  if (best && violations(nextPlan,cargo,true).length) throw new Error('Son denge doğrulaması başarısız; önceki plan korundu.');
  const placed=new Set(Object.values(nextPlan));
  const waiting=added.filter(item=>!placed.has(item.id));
  return {plan:nextPlan,waiting,balanced:!!best,waitingReasons:Object.fromEntries(waiting.map(item=>[item.id,
    candidates.get(item.id).length
      ? 'Mevcut yerleşimler ve kilitler korunarak kapasite ve denge sınırlarını sağlayan yer bu aramada bulunamadı.'
      : 'Boş ve kilitsiz pozisyonlarda ağırlık, ölçü veya hedef kontur doğrulaması sağlanamadı.']))};
}
