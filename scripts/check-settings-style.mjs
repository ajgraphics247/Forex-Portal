// Verify that the production route actually includes its dedicated Admin stylesheet.
// Run after npm run build; this catches missing styles without a live Supabase account.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
const root='.next/static';
const assets=readdirSync(root,{recursive:true,withFileTypes:true})
  .filter(f=>f.isFile()&&f.name.endsWith('.css'))
  .map(f=>path.join(f.parentPath??f.path,f.name));
assert.ok(assets.length,'Production CSS was not generated');
const css=assets.map(f=>readFileSync(f,'utf8')).join('\n');
for(const [selector,prop] of [
 ['.settings-split','display:grid'],['.settings-list','display:grid'],
 ['.settings-list button','display:flex'],['.settings-form','display:flex'],
 ['.settings-form-head','display:flex'],['.settings-form textarea','resize:vertical'],
 ['.email-preview','border-radius:9px'],['.settings-fields','display:grid'],
 ['.permission-choice','display:flex'],['.integration-state','display:flex'],
 ['.client-preview-banner','display:flex'],['.preview-nav','display:flex']
]){
 const escaped=selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const declarations=[...css.matchAll(new RegExp(escaped+'\\s*\\{([^}]+)\\}','g'))].map(m=>m[1]);
 assert.ok(declarations.some(d=>d.includes(prop)),selector+' style missing from compiled CSS ('+prop+')');
}
assert.match(css,/\.settings-list button\.selected-template\s*\{/);
assert.match(css,/@media\s*\(max-width:930px\)/);
const component=readFileSync('app/components/AdminSettings.tsx','utf8');
assert.ok(component.includes("import './admin-settings.css'"));
const html=readFileSync('.next/server/app/index.html','utf8');
assert.ok(assets.some(f=>html.includes('/_next/static/'+path.relative(root,f).replaceAll(path.sep,'/'))&&readFileSync(f,'utf8').includes('.settings-split')),'Root page does not reference the compiled settings stylesheet');
console.log('PASS: settings stylesheet imported and linked by root route, desktop/mobile rules, permission and integration styling.');
