import { parse } from 'yaml';
import specification from '../../../docs/openapi.yaml?raw';

interface Schema {
  $ref?: string;
  allOf?: Schema[];
  type?: string;
  format?: string;
  description?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: string[];
  example?: unknown;
  default?: unknown;
}

interface Content {
  content?: { 'application/json'?: { schema: Schema } };
}

interface Parameter {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema: Schema;
}

interface Response extends Content {
  description: string;
  headers?: Record<string, { description?: string }>;
}

type Reference = { $ref: string };
type Method = 'get' | 'post' | 'patch' | 'delete';

interface Operation {
  operationId: string;
  parameters?: (Parameter | Reference)[];
  requestBody?: Content;
  responses: Record<string, Response | Reference>;
}

const contract = parse(specification, { maxAliasCount: 10000 }) as {
  openapi: string;
  info: { title: string; version: string };
  servers: [{ url: string }];
  paths: Record<string, Partial<Record<Method, Operation>> & { parameters?: (Parameter | Reference)[] }>;
  components: {
    parameters: Record<string, Parameter>;
    responses: Record<string, Response>;
    schemas: Record<string, Schema>;
  };
};

function resolve<T>(value: T | Reference, components: Record<string, T>): T {
  return typeof value === 'object' && value !== null && '$ref' in value
    ? components[(value as Reference).$ref.split('/').at(-1) ?? '']!
    : (value as T);
}

export function fields(schema: Schema, prefix = ''): { name: string; schema: Schema; required: boolean }[] {
  const resolved = resolve(schema, contract.components.schemas);
  const sources = [resolved, ...(resolved.allOf ?? [])];
  const required = new Set(sources.flatMap((part) => part.required ?? []));
  const properties = Object.assign({}, ...sources.map((part) => part.properties)) as Record<string, Schema>;
  return Object.entries(properties).flatMap(([key, value]) => {
    const field = resolve(value, contract.components.schemas);
    const name = `${prefix}${key}`;
    return [
      { name, schema: field, required: required.has(key) },
      ...fields(field.items ?? field, `${name}${field.items ? '[]' : ''}.`),
    ];
  });
}

export function schemaType(schema: Schema): string {
  const resolved = resolve(schema, contract.components.schemas);
  if (resolved.items) return `${schemaType(resolved.items)}[]`;
  return resolved.format ? `${resolved.type} · ${resolved.format}` : (resolved.type ?? 'object');
}

const methodLabels = { get: 'Lihat', post: 'Buat', patch: 'Ubah', delete: 'Hapus' };
const methods = Object.keys(methodLabels) as Method[];

export const endpointGroups = Object.entries(contract.paths).flatMap(([path, collection]) => {
  if (path.includes('/{')) return [];
  const entries = [path, `${path}/{id}`];
  const operations = entries.flatMap((entry) => {
    const item = contract.paths[entry];
    if (!item) return [];
    return methods.flatMap((method) => {
      const operation = item[method];
      if (!operation) return [];
      const title = method === 'get' ? (entry === path ? 'Daftar' : 'Detail') : methodLabels[method];
      return [{
        id: operation.operationId,
        method: method.toUpperCase(),
        title,
        path: entry,
        parameters: [...(item.parameters ?? []), ...(operation.parameters ?? [])].map((parameter) =>
          resolve(parameter, contract.components.parameters),
        ),
        body: operation.requestBody?.content?.['application/json']?.schema,
        responses: Object.entries(operation.responses).map(([status, response]) => ({
          status,
          ...resolve(response, contract.components.responses),
        })),
      }];
    });
  });
  return [{ path, name: path.slice(1).replaceAll('-', ' '), operations }];
});

export const basePath = contract.servers[0].url;
export const apiVersion = contract.info.version;
export const openApiVersion = contract.openapi;
export const downloadUrl = `data:application/yaml;charset=utf-8,${encodeURIComponent(specification)}`;
