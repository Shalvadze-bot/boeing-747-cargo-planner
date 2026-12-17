import test from 'node:test';
import assert from 'node:assert/strict';
import {pieceLinks,dimensionConflict} from '../src/features/pmc/piece-links.mjs';
const rows=[{id:'K01',name:'A',quantity:2,width:50,length:20,height:'30'},{id:'K02',name:'K01 · B',quantity:1,width:10,length:20,height:30}];
const result={placements:[{rowId:'K01',id:'K01:2',w:20,l:30,h:50,palletIndex:2},{rowId:'K02',id:'K02:1',w:20,l:10,h:30,palletIndex:0}],unplaced:[{id:'K01:1'}]};
test('duplicate name prefixes, multi-piece rows and unplaced copies use exact instance keys',()=>{
  const {byPiece,byRow}=pieceLinks(rows,result,false);
  assert.equal(byPiece.get('K02:1').row,rows[1]);
  assert.equal(byRow.get('K01')[1].piece.palletIndex,2);
  assert.equal(byRow.get('K01')[0].unplaced,true);
  assert.equal(pieceLinks(rows,result,true).byPiece.size,0);
});
test('rotation preserves edge lengths, obsolete dimensions block linking',()=>{
  assert.equal(dimensionConflict(rows,result),null);
  assert.equal(dimensionConflict([{...rows[0],height:31},rows[1]],result),'K01:2');
});
