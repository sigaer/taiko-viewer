import { randomUUID } from 'node:crypto';
import type { Tx } from './connection.ts';

type Domain = 'identity' | 'product';
type Node = {
  document_id: string;
  path: string;
  kind: string;
  string_value: string | null;
  numeric_text: string | null;
  flag: boolean | null;
};

/** Mirrors da2.relations.document. Nested values live in typed SQL rows, never a JSON column. */
export async function writeDocument(sql: Tx, domain: Domain, run: string, input: unknown) {
  const id = randomUUID();
  const nodes: Node[] = [];
  function visit(path: string, value: any) {
    const node: Node = {
      document_id: id,
      path,
      kind: 'null',
      string_value: null,
      numeric_text: null,
      flag: null,
    };
    if (typeof value === 'string') {
      node.kind = 'text';
      node.string_value = value;
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw Error('Non-finite document number');
      node.kind = 'number';
      node.numeric_text = String(value);
    } else if (typeof value === 'boolean') {
      node.kind = 'bool';
      node.flag = value;
    } else if (value !== null) {
      if (typeof value !== 'object') throw Error('Unsupported document scalar');
      node.kind = Array.isArray(value) ? 'array' : 'object';
      for (const [key, child] of Object.entries(value)) {
        visit(path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'), child);
      }
    }
    nodes.push(node);
  }
  visit('', input);
  for (let i = 0; i < nodes.length; i += 500) {
    const rows = nodes.slice(i, i + 500).map((node) => ({ run_id: run, partition_key: 'runtime', ...node }));
    await sql`INSERT INTO ${sql(domain + '.document_node')} ${sql(rows)}`;
  }
  return id;
}

export async function readDocument(sql: Tx, domain: Domain, run: string, partition: string, id: string) {
  const nodes = await sql<Node[]>`SELECT * FROM ${sql(domain + '.document_node')}
     WHERE run_id=${run} AND partition_key=${partition} AND document_id=${id}
     ORDER BY length(path),path COLLATE "C"`;
  const values = new Map<string, any>();
  for (const node of nodes) {
    let value: any;
    switch (node.kind) {
      case 'null':
        value = null;
        break;
      case 'bool':
        value = node.flag;
        break;
      case 'text':
        value = node.string_value;
        break;
      case 'number':
        value = Number(node.numeric_text);
        if (!Number.isFinite(value)) throw Error('Invalid number');
        break;
      case 'array':
        value = [];
        break;
      case 'object':
        value = {};
        break;
      default:
        throw Error('Unknown SQL document type');
    }
    if (node.path !== '') {
      const slash = node.path.lastIndexOf('/');
      const parent = values.get(node.path.slice(0, slash));
      const key = node.path
        .slice(slash + 1)
        .replaceAll('~1', '/')
        .replaceAll('~0', '~');
      if (!parent || typeof parent !== 'object' || (Array.isArray(parent) && !/^(0|[1-9]\d*)$/.test(key)))
        throw Error('Invalid SQL document');
      Object.defineProperty(parent, key, { value, writable: true, configurable: true, enumerable: true });
    }
    values.set(node.path, value);
  }
  if (!values.has('')) throw Error('Missing SQL document');
  return values.get('');
}
