export function createSearchBudget(limit, {signal, deadline}) {
  return {
    limit, phaseLimit:limit, generated:0, probes:0, rejected:0, collisionQueries:0, collisionNeighbours:0, exactCollisionChecks:0, stopped:null,
    remaining() { return this.phaseLimit-this.generated-this.probes; },
    check() {
      if (signal?.aborted) return this.stopped='CANCELLED';
      if (performance.now()>=deadline) return this.stopped='TIME_LIMIT';
      return this.stopped;
    },
    spend(kind) {
      if (this.check()) return false;
      if (this.remaining()<=0) {
        this.stopped=this.phaseLimit<this.limit?'CONSTRUCTION_LIMIT':'CANDIDATE_LIMIT';
        return false;
      }
      this[kind]++;
      return true;
    },
  };
}
