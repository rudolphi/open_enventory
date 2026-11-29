// Run against a built editor and geckodriver on port 4445; no browser packages required.
import assert from 'node:assert/strict';
import { writeMol, readMol } from '../src/mdl.ts';
const base='http://127.0.0.1:4445';let id;
async function call(path,body,method='POST') { const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const x=(await r.json()).value;if(x?.error)throw Error(JSON.stringify(x));return x; }
const session=await call('/session',{capabilities:{alwaysMatch:{browserName:'firefox','moz:firefoxOptions':{args:['-headless']}}}});id=session.sessionId;
const run=(script,args=[])=>call(`/session/${id}/execute/sync`,{script,args});
const action=actions=>call(`/session/${id}/actions`,{actions:[{type:'pointer',id:'mouse',parameters:{pointerType:'mouse'},actions}]});
const at=async(x,y)=>run('const p=document.querySelector("#canvas").createSVGPoint();p.x=arguments[0]*19.2;p.y=-arguments[1]*19.2;const q=p.matrixTransform(document.querySelector("#canvas").getScreenCTM());return [Math.round(q.x),Math.round(q.y)];',[x,y]);
const move=async(x,y)=>{const [a,b]=await at(x,y);return action([{type:'pointerMove',duration:0,x:a,y:b,origin:'viewport'}]);};
const click=async(x,y,double=false)=>{const [a,b]=await at(x,y);const one=[{type:'pointerDown',button:0},{type:'pointerUp',button:0}];return action([{type:'pointerMove',duration:0,x:a,y:b,origin:'viewport'},...one,...(double?[{type:'pause',duration:80},...one]:[])]);};
const key=(k)=>run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:arguments[0],bubbles:true,cancelable:true}));',[k]);
const load=m=>run('window.setMolRxnfile(arguments[0]);',[writeMol(m)]);
const read=async()=>readMol(await run('return window.getMolRxnfile();'));
const atom=(label,x,y)=>({label,location:[x,y,0]});
const fixture={atoms:[atom('C',0,0),atom('C',1,0)],bonds:[{type:1,atoms:[0,1]}]};
try {
 await call(`/session/${id}/url`,{url:process.env.VECMOL_URL??'http://127.0.0.1:8011/VecMol2/?mode=mol'});
 await run('localStorage.setItem("vectormol2.settings",JSON.stringify({showHelpOnStartup:false}));document.querySelector("dialog[open]")?.close();');
 await load(fixture);await move(-.5,0);await key('C');
 assert.equal(await run('return document.querySelector(".labelbox")?.value;'),'C');
 assert.equal((await read()).atoms[0].label,'C');await key('Enter');
 assert.equal(await run('return !!document.querySelector(".labelbox");'),false);
 assert.equal((await read()).atoms[0].label,'C');
 // Bond hover goes to the nearer endpoint and does not change it until Return.
 await move(.1,0);await key('N');assert.equal((await read()).atoms[1].label,'C');await key('Enter');assert.equal((await read()).atoms[1].label,'N');
 for(const tool of ['Select','Single bond']) {
  await load(fixture);
  const found=await run('const b=[...document.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")===arguments[0]);b?.click();return !!b;',[tool]);
  assert.ok(found,`tool ${tool}`);
  await click(-.5,0,true);
  assert.equal(await run('return !!document.querySelector(".labelbox");'),true,`double click ${tool}`);
  await run('document.querySelector(".labelbox").value="Cl";');await key('Enter');
  const m=await read();assert.equal(m.atoms[0].label,'Cl');assert.equal(m.atoms.length,2);assert.equal(m.bonds.length,1);
 }
 await call(`/session/${id}/url`,{url:(process.env.VECMOL_URL??'http://127.0.0.1:8011/VecMol2/').split('?')[0]+'?mode=rxn'});
 for(const type of [2,3]) {
   const m={atoms:[atom('C',0,0),atom('C',1,0),atom('C',-3,2),atom('Br',-4,2)],bonds:[{type,atoms:[0,1]},{type:1,atoms:[2,3]}]};
   await load(m); const before=await read();const ps=before.atoms.map(a=>a.location);
   await run(`document.querySelector('button[aria-label="Reaction arrow"]').click();`);
   if(type===3) {
     const [sx,sy]=await at(ps[1][0]+3,ps[0][1]),[ex,ey]=await at(ps[1][0]+5.5,ps[0][1]);
     await action([{type:'pointerMove',duration:0,x:sx,y:sy,origin:'viewport'},{type:'pointerDown',button:0},{type:'pointerMove',duration:200,x:ex,y:ey,origin:'viewport'},{type:'pointerUp',button:0}]);
   } else await click(ps[1][0]+3,ps[0][1]);
   assert.ok(await run('return !!document.querySelector("line.selitem") && !!document.querySelector(".grip");'),'active reaction arrow stays highlighted');
   if(type===2) {
     await key('Escape');
     assert.equal(await run(`return document.querySelector('button[aria-label="Single bond"]').getAttribute('aria-pressed');`),'true');
     assert.equal(await run('return document.querySelectorAll(".selitem,.markjoin,.markleave,.join-line,.grip").length;'),0);
     await run(`document.querySelector('button[aria-label="Reaction arrow"]').click();`);
   }
   await click(...ps[0].slice(0,2));
   if(type===3) {
     await key('Escape');
     assert.equal(await run('return document.querySelectorAll(".selitem,.markjoin,.markleave,.join-line,.grip").length;'),0);
     assert.equal(await run(`return document.querySelector('button[aria-label="Single bond"]').getAttribute('aria-pressed');`),'true');
     await run(`document.querySelector('button[aria-label="Reaction arrow"]').click();`);
     await click(...ps[0].slice(0,2));
   }
   assert.equal(await run('return document.querySelectorAll(".join-line").length;'),1,JSON.stringify(await run('return {note:document.querySelector("#note").textContent,pressed:[...document.querySelectorAll("button[aria-pressed=true]")].map(b=>b.getAttribute("aria-label"))};')));
   await move(...ps[2].slice(0,2));
   assert.ok(await run('const l=document.querySelector(".join-line");return Math.abs(+l.getAttribute("x2")-arguments[0]*19.2)<.1;',[ps[2][0]]));
   await click((ps[0][0]+ps[1][0])/2,(ps[0][1]+ps[1][1])/2);
   await click(...ps[2].slice(0,2));
   assert.equal(await run('return document.querySelectorAll(".join-line").length;'),1);
   await click(...ps[3].slice(0,2));
   assert.match(await run('return document.querySelector("#note").textContent;'),/Product drawn/);
   assert.equal(await run(`return document.querySelector('button[aria-label="Select"]').getAttribute('aria-pressed');`),'true');
   const rxn=await run('return window.getMolRxnfile();');const chunks=rxn.split('$MOL');assert.ok(chunks.length>=4);
   const product=readMol(chunks.at(-1).replace(/^\r?\n/,''));
   assert.equal(product.atoms.length,4);assert.equal(product.bonds.length,3);
   assert.ok(product.bonds.some(b=>b.type===type-1));
 }
 // Long donor: turning its upward leaving group to the left swings its downward chain
 // across the original arrow. It must remain a reactant, before and after Clean Up.
 for(const reverse of [false,true]) {
   const m={atoms:[atom('C',0,0),atom('C',-1,0),atom('C',4,0),atom('Br',4,1)],bonds:[{type:1,atoms:[0,1]},{type:1,atoms:[2,3]}]};
   for(let i=1;i<=8;i++){m.atoms.push(atom('C',4,-i));m.bonds.push({type:1,atoms:[i===1?2:m.atoms.length-2,m.atoms.length-1]});}
   await load(m);const ps=(await read()).atoms.map(a=>a.location);
   await run(`document.querySelector('button[aria-label="Reaction arrow"]').click();`);
   await click(ps[2][0]+2,ps[2][1]);
   await click(...ps[reverse?2:0].slice(0,2));await click(...ps[reverse?0:2].slice(0,2));await click(...ps[3].slice(0,2));
   assert.match(await run('return document.querySelector("#note").textContent;'),/Byproduct selected/);
   assert.equal(await run(`return document.querySelector('button[aria-label="Select"]').getAttribute('aria-pressed');`),'true');
   assert.equal(await run('return document.querySelectorAll(".sel").length;'),2,'HBr atoms selected');
   assert.equal(await run('return document.querySelectorAll("rect.selitem").length;'),1,'byproduct plus sign selected');
   assert.equal(await run('return document.querySelectorAll("line.selitem,.markjoin,.markleave,.join-line,.grip").length;'),0,'reaction marking ended');
   const pending=await run('return window.getMolRxnfile();');
   assert.equal(+pending.split('\n')[4].slice(3,6),2,'main product and byproduct');
   const byproduct=readMol(pending.split('$MOL').at(-1).replace(/^\r?\n/,''));
   assert.deepEqual(byproduct.atoms.map(a=>a.label).sort(),['Br','H']);
   await key(reverse?'Delete':'Enter');
   if(!reverse) assert.equal(await run('return window.getMolRxnfile();'),pending,'Return keeps byproduct unchanged');
   assert.equal(await run(`return [...document.querySelectorAll('#canvas text')].filter(t=>t.textContent==='+').length;`),reverse?0:1,'plus sign is removed or kept with its byproduct');
   assert.equal(await run('return document.querySelectorAll(".sel,.selitem").length;'),0,'Return/Delete clears the pending selection');

   const start=await run('return window.getAtoms(2);');
   const initialAngle=Math.atan2(start[2].y-start[0].y,start[2].x-start[0].x);
   for(const cleanup of [0,1,2]) {
     if(cleanup) await run(`document.querySelector('button[aria-label="Clean up structure"]').click();`);
     const rxn=await run('return window.getMolRxnfile();');
     const counts=rxn.split('\n')[4];
     assert.equal(+counts.slice(0,3),2,`rotation retains two reactants; reverse=${reverse}, cleanup=${cleanup}`);
     assert.equal(+counts.slice(3,6),reverse?1:2,'optional byproduct kept or removed');
     assert.equal(+(counts.slice(6,9)||0),0,'no reagent stranded over the arrow');
     const geometry=await run(`const arrow=[...document.querySelectorAll('#canvas > g > path')].at(-1).getBBox();return {left:arrow.x/19.2,right:(arrow.x+arrow.width)/19.2,reactants:[...window.getAtoms(0),...window.getAtoms(1)],product:window.getAtoms(2)};`);
     const prod=geometry.product, donor=await run('return window.getAtoms(1);');
     const productAngle=Math.atan2(prod[2].y-prod[0].y,prod[2].x-prod[0].x);
     const leavingAngle=Math.atan2(donor[1].y-donor[0].y,donor[1].x-donor[0].x);
     const delta=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
     assert.ok(delta(productAngle,initialAngle)<1e-7,'Clean Up preserves the chosen product bond direction');
     assert.ok(delta(leavingAngle,productAngle+Math.PI)<1e-7,'starting leaving group faces the same bond as its product counterpart');
     assert.ok(Math.max(...geometry.reactants.map(a=>a.x)) < geometry.left-.5,'all reactant atoms clear the arrow');
     assert.ok(Math.min(...geometry.product.map(a=>a.x)) > geometry.right+.5,'all product atoms clear the arrow');
     // The reagent remains the same intact 10-atom structure through rotation and cleanup.
     const blocks=rxn.split('$MOL').slice(1).map(t=>readMol(t.replace(/^\r?\n/,'')));
     assert.deepEqual(blocks.slice(0,2).map(m=>m.atoms.length).sort((a,b)=>a-b),[2,10]);
   }
   const first=await run('return window.getAtoms(0)[0];');await click(first.x,first.y);
   assert.equal(await run('return document.querySelectorAll(".markjoin,.markleave,.join-line").length;'),0);
   await key('Escape');
 }
 // A plus sign is placed once, then Single Bond; a reaction arrow is drawn once, then the tool only marks atoms (the
 // arrow button again draws another arrow).
 await load({atoms:[atom('C',-3,0)],bonds:[]});
 const pressed=()=>run(`return document.querySelector('#bar button[aria-pressed="true"]')?.getAttribute('aria-label');`);
 const paths=()=>run('return document.querySelectorAll("#canvas > g > path").length;');
 await run(`document.querySelector('button[aria-label="Plus sign"]').click();`);await click(0,0);
 assert.equal(await pressed(),'Single bond','Single Bond after a plus sign');
 await run(`document.querySelector('button[aria-label="Reaction arrow"]').click();`);await click(2,0);
 const drawn=await paths();await click(2,-3);
 assert.equal(await paths(),drawn,'no second arrow in marking mode');assert.equal(await pressed(),'Reaction arrow');
 await run(`document.querySelector('button[aria-label="Reaction arrow"]').click();`);await click(2,-3);
 assert.ok(await paths()>drawn,'the arrow button again draws another arrow');
 await key('Escape');
 console.log('Browser checks passed: editing, active arrow, Escape to Single Bond, automatic Select, byproduct Return/Delete, reaction geometry and repeated Clean Up, plus sign and arrow used once.');
} finally {await call(`/session/${id}`,undefined,'DELETE');}
