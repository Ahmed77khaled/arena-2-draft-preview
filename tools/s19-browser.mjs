import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {chromium} from "playwright-core";
import {PNG} from "pngjs";
const [url,out]=process.argv.slice(2); await mkdir(out,{recursive:true});
const sourceSha=process.env.S19_SOURCE_SHA;
const profiles=[["projector-normal",1440,810,"projector","no-preference"],["cinematic-normal",1280,720,"cinematic","no-preference"],["projector-reduced",1440,810,"projector","reduce"],["cinematic-reduced",1280,720,"cinematic","reduce"]].filter(([name])=>!process.env.S19_PROFILE||name===process.env.S19_PROFILE);
const pane='.api-canvas[data-active="true"]';
const selectors=[".api-input",".api-links:nth-child(2) .api-rail:not(.api-reverse)",".api-gate-top",".api-links:nth-child(4) .api-rail:not(.api-reverse)",".api-model-core",".api-links:nth-child(4) .api-reverse",".api-gate-bottom",".api-links:nth-child(2) .api-reverse",".api-output",".api-take"];
const names=["input","request","prepare","prepared","inference","modelOutput","returnLabel","response","prediction","takeaway"];
const browser=await chromium.launch();
async function trace(page) {
 await page.evaluate(({selectors})=>{
   const target=document.querySelector(".api-canvas"), frames=[]; let start, raf;
   const obs=new MutationObserver(()=>{if(start===undefined&&target.dataset.active==="true")start=performance.now()});
   obs.observe(target,{attributes:true,attributeFilter:["data-active"]});
   const tick=()=>{if(start!==undefined){
     const op=e=>+getComputedStyle(e).opacity;
     const pulse=[...target.querySelectorAll(".api-pulse")].map(e=>({opacity:op(e),left:parseFloat(getComputedStyle(e).left)/e.parentElement.clientWidth}));
     frames.push({t:performance.now()-start,ancestor:op(target),stages:selectors.map(q=>op(target.querySelector(q))),pulse});
   }raf=requestAnimationFrame(tick)};raf=requestAnimationFrame(tick);
   window.finishApi=()=>{obs.disconnect();cancelAnimationFrame(raf);return frames};
 },{selectors});
}
async function settle(page) {
 await page.waitForFunction(()=>{const s=document.querySelector('.api-canvas[data-active="true"]');if(!s)return false;
 for(let e=s;e;e=e.parentElement){const c=getComputedStyle(e);if(+c.opacity<.995||c.visibility!=="visible"||c.display==="none")return false}
 return [...s.querySelectorAll(".api-stage,.reveal")].every(e=>+getComputedStyle(e).opacity>=.995);
 },{},{timeout:20000});
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
}
function verifyTrace(frames,normal) {
 assert.ok(frames.length>0);
 const times=names.map((_,i)=>frames.find(f=>f.stages[i]>=.6)?.t);
 assert.ok(times.every(Number.isFinite),JSON.stringify(times));
 if(normal){
 assert.ok(times.every((t,i)=>!i||t>times[i-1]),JSON.stringify(times));
 const order=[0,2,3,1];
 for(const [i,index] of order.entries()){
   const active=frames.filter(f=>f.pulse[index].opacity>.45); assert.ok(active.length>=2,"pulse "+index);
   const delta=active.at(-1).pulse[index].left-active[0].pulse[index].left;
   assert.ok(i<2?delta>.25:delta<-.25,"direction "+index+" "+delta);
 }
 }else{assert.ok(frames[0].stages.every(x=>x===1));assert.ok(frames.every(f=>f.pulse.every(p=>p.opacity===0)));}
 return Object.fromEntries(names.map((n,i)=>[n,times[i]]));
}
async function verifyLayout(page){
 const l=await page.locator(pane).evaluate(s=>{
 const b=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
 const q=x=>s.querySelector(x); const body=b(q(".api-body")),footer=b(q(".deck-bar")),journey=b(q(".api-journey"));
 const nodes=[...s.querySelectorAll(".api-node")].map(b);
 const regions=Object.fromEntries(["#api-heading",".api-client h3",".api-input strong",".api-gateway h3",".api-gate-top strong",".api-model h3",".api-model-core strong",".api-output strong",".api-take strong"].map(x=>[x,b(q(x))]));
 return {body,footer,journey,nodes,regions,clearance:footer.top-body.bottom,status:q(".api-status").textContent,counter:q("time").textContent,
 overflow:[...s.querySelectorAll(".api-node,.api-slot,.api-rail,.api-take,.api-context")].filter(e=>e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1).map(e=>e.className),
 docOverflow:[document.documentElement.scrollWidth-innerWidth,document.documentElement.scrollHeight-innerHeight]};
 });
 assert.match(l.counter,/19\s*\/\s*24/);assert.equal(l.status,"Implementation evidence pending");assert.ok(l.clearance>1);assert.deepEqual(l.overflow,[]);assert.ok(l.docOverflow.every(v=>v<=1));assert.ok(l.nodes.every((n,i)=>n.top>=l.journey.top-1&&n.bottom<=l.journey.bottom+1&&(!i||n.left>l.nodes[i-1].right+1)));return l;
}
function verifyPixels(bytes,regions){
 const png=PNG.sync.read(bytes);const result={};
 for(const [name,r] of Object.entries(regions)){
 let count=0;
 for(let y=Math.max(0,Math.ceil(r.top));y<Math.min(png.height,Math.floor(r.bottom));y++)
 for(let x=Math.max(0,Math.ceil(r.left));x<Math.min(png.width,Math.floor(r.right));x++){const i=(y*png.width+x)*4;if(Math.min(png.data[i],png.data[i+1],png.data[i+2])>=112&&png.data[i+1]>=160)count++}
 assert.ok(count>=24,"expected painted text "+name+" "+count);result[name]=count;
 }return result;
}
const reports=[];
for(const [name,width,height,mode,reducedMotion] of profiles){
 const context=await browser.newContext({viewport:{width,height},reducedMotion,deviceScaleFactor:1});
 const page=await context.newPage(),errors=[];const normal=reducedMotion==="no-preference";
 page.on("pageerror",e=>errors.push(e.message));page.on("console",m=>{if(m.type()==="error")errors.push(m.text())});page.on("requestfailed",r=>errors.push(r.url()+" "+r.failure()?.errorText));page.on("response",r=>{if(r.status()>=400)errors.push(r.status()+" "+r.url())});
 const report={name,sourceSha};const shot=label=>page.screenshot({path:join(out,name+"-"+label+".png")});
 try{
 const address=new URL(url);address.searchParams.set("mode",mode);await page.goto(address.href);
 await page.locator('.frame[data-opening-state="waiting"]').waitFor();
 assert.equal(await page.locator('meta[name="x-ids-source-sha"]').getAttribute("content"),sourceSha);
 await page.keyboard.press("ArrowRight");await page.locator('.frame[data-opening-state="complete"]').waitFor({timeout:35000});
 await page.keyboard.press("ArrowRight");await page.locator('.frame[data-slide="team"]').waitFor();await page.locator(".supervision-bridge").waitFor({state:"detached",timeout:25000});
 await page.keyboard.press("End");await page.locator('.frame[data-slide="limitations"]').waitFor();await trace(page);await page.keyboard.press("ArrowLeft");await page.locator(pane).waitFor({state:"attached"});
 if(normal){await page.waitForFunction(()=>{const s=document.querySelector('.api-canvas[data-active="true"]');return s&&+getComputedStyle(s.querySelector(".api-gate-top")).opacity>.8&&+getComputedStyle(s.querySelector(".api-output")).opacity<.01});await shot("request");}
 await settle(page);report.initial=verifyTrace(await page.evaluate(()=>window.finishApi()),normal);report.layout=await verifyLayout(page);report.pixels=verifyPixels(await shot("final"),report.layout.regions);assert.ok(await page.locator(pane).getByRole("button",{name:"Next slide"}).isEnabled());
 await page.keyboard.press("ArrowLeft");await page.locator('.frame[data-slide="integration"]').waitFor();await page.waitForFunction(()=>+getComputedStyle(document.querySelector(".api-canvas")).opacity<.02);await trace(page);await page.keyboard.press("ArrowRight");await settle(page);report.replay=verifyTrace(await page.evaluate(()=>window.finishApi()),normal);report.replayPixels=verifyPixels(await shot("replay"),(await verifyLayout(page)).regions);
 await page.keyboard.press("f");await page.waitForFunction(()=>document.fullscreenElement?.classList.contains("screen"));await page.waitForFunction(()=>document.fullscreenElement?.contains(document.getElementById("draft-review-notice")));await settle(page);report.fullscreenPixels=verifyPixels(await shot("fullscreen"),(await verifyLayout(page)).regions);assert.deepEqual(errors,[]);report.passed=true;
 }catch(e){report.failure=String(e);report.passed=false;await shot("failure").catch(()=>{});}
 report.errors=errors;reports.push(report);await writeFile(join(out,"summary.json"),JSON.stringify({sourceSha,profiles:reports},null,2));console.log(JSON.stringify({name,passed:report.passed,failure:report.failure,errors,clearance:report.layout?.clearance,initial:report.initial,replay:report.replay}));await context.close();
}
await browser.close();assert.ok(reports.length&&reports.every(r=>r.passed));
