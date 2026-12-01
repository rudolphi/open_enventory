import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productOf, ready, decided, orientProductForReactants } from '../src/react.ts';
const atom = (label, x, y, rest = {}) => ({ label, location: [x,y,0], ...rest });
const sample = (type = 2) => ({atoms:[atom('C',0,0),atom('C',1,0),atom('C',-3,2),atom('Br',-4,2)],bonds:[{type,atoms:[0,1]},{type:1,atoms:[2,3]}]});
const bond = (m,a,b) => m.bonds.find(x=>x.atoms.includes(a)&&x.atoms.includes(b));
for (const type of [2,3]) for (const reverse of [false,true]) test(`addition ${type}, reversed joining order ${reverse}`,()=>{
  const m=sample(type), original=structuredClone(m);
  const marks={join:reverse?[2,0]:[0,2],leave:[3],bond:0};
  assert.equal(ready(m,marks),true);
  const {mol:p,from}=productOf(m,marks);
  const at=i=>from.indexOf(i);
  assert.equal(p.atoms.length,4);
  assert.equal(bond(p,at(0),at(1)).type,type-1);
  assert.equal(bond(p,at(0),at(2)).type,1);
  assert.equal(bond(p,at(1),at(3)).type,1);
  assert.equal(bond(p,at(2),at(3)),undefined);
  const side=p.atoms[at(2)].location[1]*p.atoms[at(3)].location[1];
  assert.ok(type===3?side>0:side<0);
  assert.deepEqual(m,original);
});
test('the entire leaving group transfers, keeping its internal bonds',()=>{
 const m=sample();m.atoms[3]=atom('O',-4,2);m.atoms.push(atom('C',-5,2));m.bonds.push({type:1,atoms:[3,4]});
 const {mol:p}=productOf(m,{join:[0,2],leave:[3],bond:0});
 assert.equal(p.atoms.length,5);assert.ok(bond(p,1,3));assert.ok(bond(p,3,4));assert.equal(bond(p,2,3),undefined);
});
test('hydrogen donor loses one written H, far end gains an explicit H',()=>{
 const m={atoms:[atom('C',0,0),atom('C',1,0,{implicitHCount:2}),atom('O',-3,2,{text:'OH'})],bonds:[{type:2,atoms:[0,1]}]};
 const {mol:p}=productOf(m,{join:[0,2],leave:[],bond:0});
 assert.equal(p.atoms[2].text,undefined);assert.equal(p.atoms[1].implicitHCount,3);assert.equal(p.bonds.length,2);
});
test('fully substituted alkene does not need a hydrogen on its joining atom',()=>{
 const m=sample();m.atoms[0].implicitHCount=0;
 assert.equal(ready(m,{join:[0,2],leave:[3],bond:0}),true);
});
test('ordinary substitution still removes the leaving group',()=>{
 const m=sample();const {mol:p,from}=productOf(m,{join:[0,2],leave:[3]});
 assert.equal(p.atoms.length,3);assert.equal(from.includes(3),false);assert.ok(bond(p,0,2));assert.equal(bond(p,0,1).type,2);
});
test('invalid addition marks do not create a product',()=>{
 for(const marks of [{join:[0,1],leave:[],bond:0},{join:[0,2],leave:[3],bond:1},{join:[0,2],leave:[3],bond:99},{join:[0],leave:[],bond:0}]) assert.equal(productOf(sample(),marks),undefined);
});
test('a donor without H or a detachable group is refused',()=>{
 const m=sample();m.atoms[2].implicitHCount=0;
 assert.equal(ready(m,{join:[0,2],leave:[],bond:0}),2);
});

const { faceReactants, reactsTowards } = await import('../src/react.ts');
for(const swapped of [false,true]) for(const reversed of [false,true]) for(const axis of [[1,0],[0,1]]) test(`reacting groups face each other: swapped=${swapped}, reversed=${reversed}, axis=${axis}`,()=>{
 const u=axis,v=[-u[1],u[0]],sign=swapped?-1:1;
 const origin=(along,across)=>[u[0]*along+v[0]*across,u[1]*along+v[1]*across];
 const p=origin(-3*sign,2),q=origin(3*sign,-1);
 const m={atoms:[atom('C',...p),atom('Br',p[0]+Math.cos(2.2),p[1]+Math.sin(2.2)),atom('C',...q),atom('Cl',q[0]+Math.cos(-.7),q[1]+Math.sin(-.7))],bonds:[{type:1,atoms:[0,1]},{type:1,atoms:[2,3]}]};
 const saved=structuredClone(m), marks={join:reversed?[2,0]:[0,2],leave:[1,3]};
 const out=faceReactants(m,marks,axis);
 const d0=reactsTowards(out,marks,0,()=>[0,1]),d1=reactsTowards(out,marks,2,()=>[0,1]);
 assert.ok(Math.abs(d0[0]*u[0]+d0[1]*u[1]-sign)<1e-8);
 assert.ok(Math.abs(d1[0]*u[0]+d1[1]*u[1]+sign)<1e-8);
 const a=out.atoms[0].location,b=out.atoms[2].location;
 assert.ok(Math.abs((a[0]-b[0])*v[0]+(a[1]-b[1])*v[1])<1e-8);
 assert.deepEqual(m,saved);assert.deepEqual(out.bonds,m.bonds);
});


const { cleanUp } = await import('../src/chemistry.ts');
const { matchReactionDirections } = await import('../src/react.ts');
const angle = (m, i, j) => Math.atan2(m.atoms[j].location[1]-m.atoms[i].location[1],m.atoms[j].location[0]-m.atoms[i].location[0]);
const sameAngle = (a,b) => assert.ok(Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))<1e-7,`${a} should equal ${b}`);
for(const degrees of [30,-30,150,-150]) test(`cleanup keeps product and both leaving bonds at ${degrees} degrees`,()=>{
 const a=degrees*Math.PI/180;
 let m={atoms:[atom('C',-5,0),atom('Br',-4,0),atom('C',0,0),atom('Cl',1,0),atom('C',6,0),atom('C',6+Math.cos(a),Math.sin(a))],bonds:[{type:1,atoms:[0,1]},{type:1,atoms:[2,3]},{type:1,atoms:[4,5],layoutAnchor:true}]};
 const marks={join:[0,2],leave:[1,3]};
 m=matchReactionDirections(cleanUp(m),marks,[4,5]);
 for(let n=0;n<3;n++) {
   sameAngle(angle(m,4,5),a);sameAngle(angle(m,0,1),a);sameAngle(angle(m,2,3),a+Math.PI);
   m=cleanUp(m);
 }
});


const { byproductOf } = await import('../src/react.ts');
test('two leaving groups combine into a byproduct without changing the reactants',()=>{
 const m={atoms:[atom('C',0,0),atom('Br',1,0),atom('C',3,0),atom('Cl',4,0)],bonds:[{type:1,atoms:[0,1]},{type:1,atoms:[2,3]}]};
 const original=structuredClone(m),marks={join:[0,2],leave:[1,3]};
 const p=byproductOf(m,marks);
 assert.deepEqual(p.atoms.map(a=>a.label),['Br','Cl']);assert.equal(p.bonds.length,1);
 assert.deepEqual(m,original);
});
test('a hydrogen lost by the other partner joins the selected leaving group',()=>{
 const p=byproductOf(sample(),{join:[0,2],leave:[3]});
 assert.deepEqual(p.atoms.map(a=>a.label),['H','Br']);assert.equal(p.bonds.length,1);
});
test('whole leaving groups are retained, with their internal bonds',()=>{
 const m=sample();m.atoms[3]=atom('O',-4,2);m.atoms.push(atom('C',-5,2));m.bonds.push({type:1,atoms:[3,4]});
 const p=byproductOf(m,{join:[0,2],leave:[3]});
 assert.deepEqual(p.atoms.map(a=>a.label),['H','O','C']);assert.equal(p.bonds.length,2);
});
test('two lost hydrogens form H2; additions produce no duplicate leaving-group byproduct',()=>{
 const p=byproductOf(sample(),{join:[0,2],leave:[]});
 assert.deepEqual(p.atoms.map(a=>a.label),['H','H']);assert.equal(p.bonds.length,1);
 assert.equal(byproductOf(sample(),{join:[0,2],leave:[3],bond:0}),undefined);
});

test('product turns so its new bond runs in the reactants\' left-to-right order (larger reactant on the right)',()=>{
 // Source: small CH3-Cl on the left, larger propyl-Br on the right; join C0 (left) with C2 (right).
 const src={atoms:[atom('C',0,0),atom('Cl',1,0),atom('C',5,0),atom('Br',4,0),atom('C',6,0.5),atom('C',7,0)],bonds:[{type:1,atoms:[0,1]},{type:1,atoms:[2,3]},{type:1,atoms:[2,4]},{type:1,atoms:[4,5]}]};
 const marks={join:[0,2],leave:[1,3]};
 // A product whose joining bond points the wrong way (right to left): C(left partner) at x=10, C(right partner) at x=9.
 const prod={atoms:[atom('C',10,0),atom('C',9,0),atom('C',8,0.5),atom('C',7,0)],bonds:[{type:1,atoms:[0,1]},{type:1,atoms:[1,2]},{type:1,atoms:[2,3]}]};
 const out=orientProductForReactants(prod,marks,[0,1],src);
 assert.ok(out.atoms[1].location[0]-out.atoms[0].location[0]>0);
 // Turned, not mirrored: bond lengths unchanged.
 const d=(m,a,b)=>Math.hypot(m.atoms[a].location[0]-m.atoms[b].location[0],m.atoms[a].location[1]-m.atoms[b].location[1]);
 for (const [a,b] of [[0,1],[1,2],[2,3],[0,2]]) assert.ok(Math.abs(d(out,a,b)-d(prod,a,b))<1e-9);
 // Already right: unchanged.
 assert.equal(orientProductForReactants(out,marks,[0,1],src),out);
});
test('a leaving group alone decides only when both partners are decided',()=>{
 const m={atoms:[atom('C',0,0,{implicitHCount:0}),atom('Cl',1,0),atom('C',5,0,{implicitHCount:0}),atom('C',6,0),atom('C',4,1),atom('C',4,-1),atom('C',5,1)],bonds:[{type:1,atoms:[0,1]},{type:1,atoms:[2,3]},{type:1,atoms:[2,4]},{type:1,atoms:[2,5]},{type:1,atoms:[2,6]}]};
 assert.equal(decided(m,{join:[0,2],leave:[]}),false);
 assert.equal(decided(m,{join:[0,2],leave:[1]}),false);
 assert.equal(decided(m,{join:[0,2],leave:[1,3]}),true);
});

test('water as byproduct is drawn out: H–O–H, the hydrogen of its OH label an atom of its own',()=>{
 const m={atoms:[atom('C',0,0),atom('O',1,0.5),atom('O',1,-0.5,{text:'OH'}),atom('O',5,0,{text:'OH'}),atom('C',6,0),atom('C',-1,0)],bonds:[{type:1,atoms:[0,5]},{type:2,atoms:[0,1]},{type:1,atoms:[0,2]},{type:1,atoms:[3,4]}]};
 for (const join of [[0,3],[3,0]]) {
  const p=byproductOf(m,{join,leave:[2]});
  assert.deepEqual(p.atoms.map(a=>a.label).sort(),['H','H','O']);assert.equal(p.bonds.length,2);
  const o=p.atoms.findIndex(a=>a.label==='O');
  assert.equal(p.atoms[o].text,undefined);assert.ok(p.bonds.every(b=>b.atoms.includes(o)));
 }
});
// Reaction parts (reactionStep): only a plus sign parts structures beside the arrow; reagents join by nearness.
{
  const { reactionStep } = await import('../src/react.ts');
  const { readRxn, writeRxn } = await import('../src/mdl.ts');
  const arrow = { id: 1, kind: 'reaction', from: [0, 0], to: [3, 0] };
  const at = (label, x, y, charge) => ({ label, location: [x, y, 0], ...(charge ? { charge } : {}) });
  test('K+ and tBuO- without a plus sign between them are one reactant', () => {
    const m = { atoms: [at('C', -6, 0), at('O', -5, 0, -1), at('K', -4, 0, 1), at('C', 5, 0)], bonds: [] };
    assert.deepEqual(reactionStep(m, arrow, []).reactants, [[0, 1, 2]]);
    assert.deepEqual(reactionStep(m, arrow, [[-4.5, 0]]).reactants, [[0, 1], [2]]);
    assert.deepEqual(reactionStep(m, arrow, []).products, [[3]]);
  });
  test('reagents over the arrow join only when near', () => {
    const m = { atoms: [at('K', 1, 1, 1), at('O', 2, 1, -1), at('Pd', 1.5, 3)], bonds: [] };
    assert.deepEqual(reactionStep(m, arrow, []).agents, [[0, 1], [2]]);
  });
  const mol = (atoms) => `\n  test\n\n${String(atoms.length).padStart(3)}  0  0  0  0  0  0  0  0  0999 V2000\n` +
    atoms.map(([el, x, ch]) => `${x.toFixed(4).padStart(10)}    0.0000    0.0000 ${el.padEnd(3)} 0  ${ch}  0  0  0  0  0  0  0  0  0  0`).join('\n') + '\nM  END\n';
  test('a salt stored with its ions far apart is read close together, and stays one', () => {
    const rxn = `$RXN

  test

  2  1
$MOL
${mol([['C', 0, 0]])}$MOL
${mol([['Na', 0, 3], ['O', 40, 5]])}$MOL
${mol([['N', 0, 0]])}`;
    const m = readRxn(rxn), na = m.atoms.findIndex((a) => a.label === 'Na'), o = m.atoms.findIndex((a) => a.label === 'O');
    const gap = Math.hypot(m.atoms[na].location[0] - m.atoms[o].location[0], m.atoms[na].location[1] - m.atoms[o].location[1]);
    assert.ok(gap > 1 && gap < 1.25, `Na–O ${gap}`);
    const plus = (m.captions ?? []).filter((c) => c.text === '+').map((c) => [c.x, c.y]);
    assert.deepEqual(reactionStep(m, m.arrows[0], plus).reactants.map((g) => g.length), [1, 2]);
  });
  test('structures drawn near each other are read as drawn', () => {
    const m = readRxn(`$RXN

  test

  1  1
$MOL
${mol([['K', 0, 3], ['O', 2, 5]])}$MOL
${mol([['N', 0, 0]])}`);
    const k = m.atoms.findIndex((a) => a.label === 'K'), o = m.atoms.findIndex((a) => a.label === 'O');
    assert.equal(Math.round(m.atoms[o].location[0] - m.atoms[k].location[0]), 2);
  });
  test('an RXN reactant of two fragments stays one when written again', () => {
    const rxn = `$RXN\n\n  test\n\n  2  1\n$MOL\n${mol([['K', 0, 3], ['O', 1, 5]])}$MOL\n${mol([['C', 0, 0]])}$MOL\n${mol([['N', 0, 0]])}`;
    const m = readRxn(rxn);
    const plus = (m.captions ?? []).filter((c) => c.text === '+').map((c) => [c.x, c.y]);
    const s = reactionStep(m, m.arrows[0], plus);
    assert.equal(s.reactants.length, 2);
    assert.equal(s.products.length, 1);
    assert.deepEqual(s.reactants.map((g) => g.length), [2, 1]);
    assert.match(writeRxn(m, s), /^ {2}2 {2}1$/m);
  });
}
