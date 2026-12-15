export type BotBindingRow={row_id:string;qq:string;id:string;visible:number;slot_index:number;is_current:number;source:'wahlap'|'hiroba'|'manual';display_name?:string};
export type BotBindingData={rows:BotBindingRow[];virtual:boolean};
export type BotBindingIntent=Readonly<{action:'read'|'upsert'|'current'|'remove'|'visibility';principal:string;sourceId:string|null;platform:'wahlap'|'hiroba'|null;visible:number|null;slot:number|null;forceLast?:boolean}>;
