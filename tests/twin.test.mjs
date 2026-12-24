import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseReferences } from "../src/adapters.mjs";
import { createSampleRepository } from "../src/fixtures.mjs";
import { reportHtml,writeReport } from "../src/report.mjs";
import { buildTwin,compareTwins,createSnapshot,impactPlan,queryTwin } from "../src/twin.mjs";
async function fixture(){const root=await mkdtemp(join(tmpdir(),'project-digital-twin-'));await createSampleRepository(root);return root}
test('parses static imports, HTML links, CSS references, markdown links, JSON references, and workflow uses',()=>{assert.deepEqual(parseReferences('src/main.js',"import x from './ui.js'; const y=require('./data.json')").map(item=>item.raw),['./ui.js','./data.json']);assert.deepEqual(parseReferences('public/index.html','<script src="../src/main.js"></script><a href="../docs/a.md">A</a>').map(item=>item.kind),['html-link','html-link']);assert.equal(parseReferences('styles/app.css',"@import url('./theme.css'); .x{background:url('../logo.svg')}").length,2);assert.equal(parseReferences('README.md','[Guide](docs/guide.md)').length,1);assert.equal(parseReferences('.github/workflows/test.yml','- uses: actions/checkout@v4').length,1)});
test('builds normalized nodes and edges from the synthetic fixture repository',async()=>{const root=await fixture();try{const twin=await buildTwin(root);assert.ok(twin.summary.files>=10);assert.ok(twin.edges.some(edge=>edge.source==='src/main.js'&&edge.target==='src/ui.js'));assert.ok(twin.nodes.some(node=>node.id==='package:left-pad'));assert.ok(twin.nodes.some(node=>node.id==='assets/manual.pdf'));assert.ok(twin.gitHistoryAvailable)}finally{await rm(root,{recursive:true,force:true})}});
test('answers dependency, page-usage, reference, and rename-impact queries without source changes',async()=>{const root=await fixture();try{const twin=await buildTwin(root),query=queryTwin(twin,'src/main.js'),plan=impactPlan(twin,'src/main.js');assert.ok(query.dependents.some(edge=>edge.source==='public/index.html'));assert.ok(query.pagesUsing.includes('public/index.html'));assert.ok(plan.affected.includes('public/index.html'));assert.ok(['low','medium','high'].includes(plan.level))}finally{await rm(root,{recursive:true,force:true})}});
test('creates safe snapshots and compares graph drift',async()=>{const root=await fixture();try{const twin=await buildTwin(root),snapshot=createSnapshot(twin),comparison=compareTwins(snapshot,twin);assert.equal(snapshot.schemaVersion,'project-digital-twin-snapshot/v1');assert.equal(comparison.edgeDelta,0);assert.deepEqual(comparison.addedNodes,[])}finally{await rm(root,{recursive:true,force:true})}});
test('writes an interactive graph report with search, filtering, risk detail, and static-analysis limitations',async()=>{const root=await fixture(),out=await mkdtemp(join(tmpdir(),'twin-report-'));try{const twin=await buildTwin(root),outputs=await writeReport(twin,out),html=await readFile(outputs.html,'utf8');for(const text of['Interactive graph','Search nodes','Node details / impact plan','Static-analysis limitation','Potential rename impact'])assert.match(html,new RegExp(text));assert.match(reportHtml(twin),/project-digital-twin\/v1/)}finally{await rm(root,{recursive:true,force:true});await rm(out,{recursive:true,force:true})}});

import { writeFile } from "node:fs/promises";
import { Script } from "node:vm";
import { reportReference } from "../src/adapters.mjs";
import { bundledTwin } from "../src/fixtures.mjs";
import { analyzeTwin } from "../src/twin.mjs";
import { demoResponse } from "../src/render.mjs";
test("synthetic fixture creation refuses existing data without deleting or replacing it",async()=>{
  const root=await mkdtemp(join(tmpdir(),"twin-existing-"));
  try{
    await writeFile(join(root,"sentinel.txt"),"fictional keep me");
    await assert.rejects(createSampleRepository(root),/empty real directory/);
    assert.equal(await readFile(join(root,"sentinel.txt"),"utf8"),"fictional keep me");
  }finally{await rm(root,{recursive:true,force:true})}
});
test("default ignores remain when adding a custom ignore and paths normalize",async()=>{
  const root=await fixture();try{
    const twin=await buildTwin(root,{ignores:["fictional-extra-ignore"]});
    assert.ok(twin.skipped.some(item=>item.path===".git"&&item.reason==="ignored"));
    assert.ok(twin.nodes.every(node=>!node.id.startsWith(".git/")));
    assert.ok(twin.edges.some(edge=>edge.source==="src/main.js"&&edge.target==="src/ui.js"));
  }finally{await rm(root,{recursive:true,force:true})}
});
test("report references remove fictional URL user info and query or fragment",()=>{
  const safe=reportReference("https://fictional-user:fictional-password@example.invalid/path?fictional-query#fragment");
  assert.equal(safe,"https://example.invalid/path");
  assert.equal(reportReference("mailto:fictional@example.invalid"),"mailto:[redacted]");
  assert.equal(reportReference("./guide.md#chapter"),"./guide.md");
});
test("comparison identifies rewiring even with unchanged edge count",()=>{
  const base=analyzeTwin(bundledTwin(),new Set(),Date.parse("2026-01-01T00:00:00Z"));
  const next=structuredClone(base);
  next.edges[0].target="docs/architecture.md";
  const result=compareTwins(base,next);
  assert.equal(result.edgeDelta,0);
  assert.equal(result.addedEdges.length,1);
  assert.equal(result.removedEdges.length,1);
});
test("hosted demo is deterministic bundled graph and builds DOM labels as text",()=>{
  const page=demoResponse("GET","/");
  assert.equal(page.status,200);
  assert.equal(page.body,demoResponse("GET","/").body);
  const twin=JSON.parse(demoResponse("GET","/project-digital-twin.json").body);
  assert.match(twin.root,/Bundled fictional architecture/);
  assert.equal(twin.gitHistoryAvailable,false);
  const scripts=[...page.body.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  new Script(scripts[1][1]);
  assert.match(page.body,/item\.dataset\.id=node.id/);
  assert.match(page.body,/title\.textContent=node.id/);
  assert.doesNotMatch(page.body,/results\.innerHTML/);
  assert.equal(demoResponse("GET","/private-report.json").status,404);
  assert.equal(demoResponse("POST","/").status,405);
});
