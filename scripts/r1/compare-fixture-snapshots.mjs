import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
export const fields = Object.freeze(['auth_users','legacy_profiles','member_profiles','member_inbox','community_audit_log','community_memberships','pautas','pauta_memberships','pauta_tasks','actions','participations','tasks','assignments','fixture_users','fixture_pautas','fixture_actions']);
export function compareSnapshots(before,after) {
  for(const snapshot of [before,after]) {
    if (!snapshot || Object.keys(snapshot).length !== fields.length || fields.some(f=>!Object.hasOwn(snapshot,f)||!Number.isSafeInteger(snapshot[f])||snapshot[f]<0)) throw new Error('COMUN_R1_CLEANUP_SNAPSHOT_INVALID');
  }
  if (before.auth_users!==0||['fixture_users','fixture_pautas','fixture_actions'].some(k=>before[k]!==0)) throw new Error('COMUN_R1_CLEANUP_BASELINE_NOT_DISPOSABLE');
  const changed=fields.filter(f=>before[f]!==after[f]);
  return {state:changed.length?'LOCAL_FIXTURE_CLEANUP_FAILED':'LOCAL_FIXTURE_COUNTS_RESTORED',checked:fields.length,changed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{const [a,b]=process.argv.slice(2);if(!a||!b)throw new Error('COMUN_R1_CLEANUP_ARGUMENTS');const r=compareSnapshots(JSON.parse(readFileSync(a,'utf8')),JSON.parse(readFileSync(b,'utf8')));console.log(JSON.stringify(r));if(r.changed.length)process.exitCode=1;}catch(e){console.error(/^COMUN_R1_[A-Z_]+$/.test(e.message)?e.message:'COMUN_R1_CLEANUP_ERROR');process.exitCode=1;}
}
