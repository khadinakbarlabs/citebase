'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Plain-language states for the Google Docs card and draft buttons (site/app/google-docs.js).
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const CB={...PLAIN_WORDS, h:()=>({})};
runInNewContext(readFileSync(join(__dirname,'../../site/app/google-docs.js'),'utf8'),{window:{CB}});
const docs=CB.googleDocs;

test('the card never claims a connection it does not have',()=>{
 assert.equal(docs.docsStatus(null).tone,'checking');
 assert.equal(docs.docsStatus({configured:false}).label,'Not available');
 assert.equal(docs.docsStatus({configured:true,connected:false}).label,'Not set up');
 assert.equal(docs.docsStatus({error:'Sign in again.'}).tone,'action');
 const on=docs.docsStatus({configured:true,connected:true});
 assert.equal(on.label,'Connected');
 assert.match(on.detail,/only open the docs it makes/);
});

test('check results read as one short next step',()=>{
 assert.equal(docs.checksText(null),'');
 assert.match(docs.checksText({ready:true}),/Checks passed/);
 assert.equal(docs.checksText({ready:false,problems:['Add a source.']}),'Checks found something to fix: Add a source.');
});

test('a missing or wrong grant offers Connect Google Docs',()=>{
 assert.equal(docs.needsConnect('Connect your Google account.'),true);
 assert.equal(docs.needsConnect('Reconnect Google Docs and allow Citebase to make its own docs.'),true);
 assert.equal(docs.needsConnect('Your Google sign-in ended. Sign in again.'),true);
 assert.equal(docs.needsConnect('The Google Doc is empty.'),false);
});
