#!/usr/bin/env node
import {webcrypto as crypto, randomBytes} from 'node:crypto';
import {readFile,writeFile,appendFile,mkdir,chmod} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const subtle=crypto.subtle, enc=new TextEncoder(), dec=new TextDecoder();
const root=resolve(fileURLToPath(new URL('../..',import.meta.url)));
const keydir=process.env.STEM2_CERT_KEY_DIR||join(homedir(),'.local','share','stem2connect-verifier');
const keyfile=join(keydir,'issuer-private.jwk');
const journal=join(keydir,'issued.jsonl');
const b64=b=>Buffer.from(b).toString('base64url');
const un64=s=>Buffer.from(s,'base64url');
const hash=async b=>Buffer.from(await subtle.digest('SHA-256',b)).toString('hex');
const argumentsMap=()=>{const a={};for(let i=3;i<process.argv.length;i+=2){if(!process.argv[i].startsWith('--')||!process.argv[i+1]||process.argv[i+1].startsWith('--'))throw Error('Use --option value pairs');a[process.argv[i].slice(2)]=process.argv[i+1]}return a};
function validateDate(date){if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw Error('Date must be a valid YYYY-MM-DD')}
async function aesKey(raw,usage){const seed=Buffer.concat([Buffer.from('STEM2CONNECT-CERT-V1:'),raw]);return subtle.importKey('raw',await subtle.digest('SHA-256',seed),'AES-GCM',false,usage)}
async function readPrivate(){let contents;try{contents=await readFile(keyfile,'utf8')}catch(e){if(e.code==='ENOENT')throw Error('Issuer private key not found. Obtain the existing key securely from an authorized organizer; see tools/certificates/README.md.');throw e}return subtle.importKey('jwk',JSON.parse(contents),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])}
async function saveRecord(id,data){
 if(!/^S2C1-[A-Za-z0-9_-]{22}$/.test(id))throw Error('Invalid ID');const raw=un64(id.slice(5));if(raw.length!==16)throw Error('Invalid ID');const digest=await hash(raw),iv=randomBytes(12);
 const ciphertext=await subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(digest)},await aesKey(raw,['encrypt']),enc.encode(JSON.stringify(data)));
 const rec={version:1,digest,iv:b64(iv),ciphertext:b64(ciphertext)};const signed=enc.encode(`S2C1|${rec.digest}|${rec.iv}|${rec.ciphertext}`);
 rec.signature=b64(await subtle.sign({name:'ECDSA',hash:'SHA-256'},await readPrivate(),signed));
 const pub=await subtle.importKey('jwk',JSON.parse(await readFile(join(root,'verify','public-key.json'),'utf8')),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);if(!await subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,un64(rec.signature),signed))throw Error('Private key does not match the website public key');
 const path=join(root,'verify','records',digest+'.json');await writeFile(path,JSON.stringify(rec)+'\n',{flag:'wx'});return path;
}
async function init(){
 await mkdir(keydir,{recursive:true,mode:0o700});await chmod(keydir,0o700);
 const kp=await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);const priv=await subtle.exportKey('jwk',kp.privateKey),pub=await subtle.exportKey('jwk',kp.publicKey);
 // Exclusive create prevents replacing a real signing identity by accident.
 await writeFile(keyfile,JSON.stringify(priv)+'\n',{mode:0o600,flag:'wx'});await writeFile(join(root,'verify','public-key.json'),JSON.stringify(pub)+'\n',{flag:'wx'});
 console.log('Issuer initialized. Private key is stored outside the website repository. Back it up securely; do not publish it.');
}
async function issue(){const a=argumentsMap();for(const x of ['name','event','date'])if(!a[x]||a[x].length>200)throw Error('Required: --name, --event, --date (maximum 200 characters each)');validateDate(a.date);const id='S2C1-'+b64(randomBytes(16));await saveRecord(id,{name:a.name,event:a.event,issued:a.date,status:'valid'});await appendFile(journal,JSON.stringify({id,name:a.name,event:a.event,issued:a.date})+'\n',{mode:0o600});console.log(`Verification ID: ${id}\nPublish the new encrypted record to make it verifiable.`)}
async function changeRecord(action){const a=argumentsMap(),id=a.id;if(!id||!/^S2C1-[A-Za-z0-9_-]{22}$/.test(id))throw Error('Required: --id valid verification ID');const raw=un64(id.slice(5)),digest=await hash(raw),path=join(root,'verify','records',digest+'.json');const rec=JSON.parse(await readFile(path,'utf8'));
 const pub=await subtle.importKey('jwk',JSON.parse(await readFile(join(root,'verify','public-key.json'),'utf8')),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);if(rec.version!==1||rec.digest!==digest||!await subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,un64(rec.signature),enc.encode(`S2C1|${rec.digest}|${rec.iv}|${rec.ciphertext}`)))throw Error('Existing record signature is invalid');
 const data=JSON.parse(dec.decode(await subtle.decrypt({name:'AES-GCM',iv:un64(rec.iv),additionalData:enc.encode(digest)},await aesKey(raw,['decrypt']),un64(rec.ciphertext))));
 let removedFingerprint=false;
 if(action==='revoke')data.status='revoked';
 else if(action==='bind'){if(!a.file)throw Error('Required: --file original PNG');const png=await readFile(resolve(a.file));if(png.length>20*1024*1024||!png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))throw Error('File must be a PNG no larger than 20 MB');data.document_sha256=await hash(png)}
 else {
  const fields={name:'name',event:'event',date:'issued',status:'status'};
  if(Object.keys(a).some(key=>key!=='id'&&!Object.hasOwn(fields,key)))throw Error('Unknown edit option');
  if(!Object.keys(fields).some(key=>Object.hasOwn(a,key)))throw Error('Provide at least one of --name, --event, --date or --status');
  for(const key of ['name','event'])if(Object.hasOwn(a,key)&&(!a[key].trim()||a[key].length>200))throw Error(`--${key} must contain 1 to 200 characters`);
  if(Object.hasOwn(a,'date'))validateDate(a.date);
  if(Object.hasOwn(a,'status')&&!['valid','revoked'].includes(a.status))throw Error('--status must be valid or revoked');
  const detailsChanged=['name','event','date'].some(key=>Object.hasOwn(a,key)&&data[fields[key]]!==a[key]);
  for(const [key,field] of Object.entries(fields))if(Object.hasOwn(a,key))data[field]=a[key];
  if(detailsChanged&&Object.hasOwn(data,'document_sha256')){delete data.document_sha256;removedFingerprint=true}
 }
 const iv=randomBytes(12),ciphertext=await subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(digest)},await aesKey(raw,['encrypt']),enc.encode(JSON.stringify(data)));const updated={version:1,digest,iv:b64(iv),ciphertext:b64(ciphertext)};updated.signature=b64(await subtle.sign({name:'ECDSA',hash:'SHA-256'},await readPrivate(),enc.encode(`S2C1|${updated.digest}|${updated.iv}|${updated.ciphertext}`)));if(!await subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,un64(updated.signature),enc.encode(`S2C1|${updated.digest}|${updated.iv}|${updated.ciphertext}`)))throw Error('Private key does not match website public key');await writeFile(path,JSON.stringify(updated)+'\n');console.log(action==='revoke'?'Marked revoked locally. Publish the change for it to take effect.':action==='bind'?'Bound original PNG fingerprint locally. Publish the change for it to take effect.':'Updated certificate locally. Publish the change for it to take effect.');if(removedFingerprint)console.log('The old PNG fingerprint was removed. Bind a new original PNG if needed.');}
try{if(process.argv[2]==='init')await init();else if(process.argv[2]==='issue')await issue();else if(process.argv[2]==='revoke')await changeRecord('revoke');else if(process.argv[2]==='bind')await changeRecord('bind');else if(process.argv[2]==='edit')await changeRecord('edit');else console.log('Usage: node tools/certificates/issuer.mjs init | issue --name "Name" --event "Event" --date YYYY-MM-DD | edit --id ID [--name "Name"] [--event "Event"] [--date YYYY-MM-DD] [--status valid|revoked] | revoke --id ID | bind --id ID --file original.png')}catch(e){console.error('Error:',e.message);process.exitCode=1}
