import { catalogDataset, freezeRows } from '../../infrastructure/da2/catalog.ts';
import schema from '@sakura-taiko/contract/schema' with {type:'json'};
import {projectCatalog} from '@sakura-taiko/contract/catalog';
import type {ApiReadVersions,CatalogVersions} from '@sakura-taiko/contract';
import { hash } from './common';
export const SCHEMA_REVISION=hash(JSON.stringify(schema));
export {difficultyToTjaCourse} from '@sakura-taiko/contract/catalog';
export {projectCatalog as mapCatalog} from '@sakura-taiko/contract/catalog';

/** One revision covers song metadata and aliases; no duplicate title field. */

const build=(songs:unknown[],aliases:unknown[],revision:string,songRevision:string,aliasRevision:string)=>{
 const projected=projectCatalog(songs,revision,aliases);
 return freezeRows({revision,songRevision,aliasRevision,songRowsHash:hash(JSON.stringify(songs)),songs:projected.songs,charts:projected.charts});
};
let latest:ReturnType<typeof build>|undefined;

/** Projecting and hashing the whole catalogue takes hundreds of milliseconds: once per revision. */
export async function catalog(){
 const [songSource,aliasSource]=await Promise.all([catalogDataset("song_data.json",16*1024*1024,10000),catalogDataset("song_alias.json",4*1024*1024,20000)]);
 const songRevision=songSource.digest;
 const aliasRevision=aliasSource.digest;
 const revision=hash(JSON.stringify({songDataSha256:songRevision,songAliasSha256:aliasRevision}));
 if(latest?.revision!==revision)latest=build(songSource.rows,aliasSource.rows,revision,songRevision,aliasRevision);
 return latest;
}
export const versions=(catalogRevision:string,scoreRevision:string|null=null,observationSource:string|null=null,capturedAt:string|null=null):ApiReadVersions=>({contractVersion:'1.1',schemaRevision:SCHEMA_REVISION,catalogRevision,scoreRevision,calculationProfile:null,observationSource,capturedAt});

/** One catalog revision for the entire public response. */
export const catalogVersions=(catalogRevision:string):CatalogVersions=>({contractVersion:'1.1',schemaRevision:SCHEMA_REVISION,catalogRevision});
