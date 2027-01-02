import { ArrowLeft, Download } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  apiVersion,
  basePath,
  downloadUrl,
  endpointGroups,
  fields,
  openApiVersion,
  schemaType,
} from '../lib/openapi-docs';

const linkStyle = 'rounded-sm text-[#00645C] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2';
const methodStyle: Record<string, string> = {
  GET: 'bg-teal-50 text-teal-800',
  POST: 'bg-blue-50 text-blue-800',
  PATCH: 'bg-amber-50 text-amber-900',
  DELETE: 'bg-red-50 text-red-800',
};

type Endpoint = (typeof endpointGroups)[number]['operations'][number];

function FieldList({ schema }: { schema: NonNullable<Endpoint['body']> }) {
  return (
    <dl className="divide-y divide-[#DCE6E8] border-y border-[#DCE6E8]">
      {fields(schema).map(({ name, schema: field, required }) => (
        <div key={name} className="py-2.5 text-sm">
          <dt className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <code className="break-all font-semibold">{name}</code>
            <span className="text-[#52656D]">{schemaType(field)}</span>
            {required && <span className="text-[#52656D]">· Wajib</span>}
          </dt>
          {field.description && <dd className="mt-1 text-[#52656D]">{field.description}</dd>}
          {field.enum && (
            <dd className="mt-1 break-words text-[#52656D]">Pilihan: {field.enum.join(', ')}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function EndpointDetails({ endpoint }: { endpoint: Endpoint }) {
  return (
    <details className="group" id={endpoint.id}>
      <summary className="cursor-pointer rounded-sm py-4 focus-visible:outline-2 focus-visible:outline-offset-2">
        <span className="ml-2 inline-flex flex-wrap items-center gap-x-2 gap-y-1 align-middle">
          <span className={`rounded px-2 py-1 font-mono text-xs font-semibold ${methodStyle[endpoint.method]}`}>
            {endpoint.method}
          </span>
          <code className="break-all text-xs sm:text-sm">{basePath}{endpoint.path}</code>
          <span className="text-sm text-[#52656D]">{endpoint.title}</span>
        </span>
      </summary>
      <div className="space-y-5 pb-5 sm:pl-5">
        {endpoint.parameters.length > 0 && (
          <section>
            <h3 className="mb-2 text-sm font-semibold">Parameter</h3>
            <dl className="space-y-2 text-sm">
              {endpoint.parameters.map((parameter) => (
                <div key={`${parameter.in}-${parameter.name}`}>
                  <dt className="flex flex-wrap gap-x-2">
                    <code className="font-semibold">{parameter.name}</code>
                    <span className="text-[#52656D]">
                      {parameter.in} · {schemaType(parameter.schema)} · {parameter.required ? 'Wajib' : 'Opsional'}
                    </span>
                  </dt>
                  {parameter.description && <dd className="text-[#52656D]">{parameter.description}</dd>}
                  {parameter.schema.default !== undefined && (
                    <dd className="text-[#52656D]">Default: {String(parameter.schema.default)}</dd>
                  )}
                </div>
              ))}
            </dl>
          </section>
        )}
        {endpoint.body && (
          <section>
            <h3 className="mb-2 text-sm font-semibold">Isi permintaan (JSON)</h3>
            <FieldList schema={endpoint.body} />
          </section>
        )}
        <section>
          <h3 className="mb-2 text-sm font-semibold">Respons</h3>
          {endpoint.responses.map(({ status, description, headers, content }) => {
            const schema = content?.['application/json']?.schema;
            return (
              <details key={status} className="border-t border-[#DCE6E8] py-2 text-sm" open={status !== 'default'}>
                <summary className="cursor-pointer py-1">
                  <code className="font-semibold">{status === 'default' ? 'Galat' : status}</code>
                  <span className="ml-2 text-[#52656D]">{description}</span>
                </summary>
                {headers && (
                  <p className="my-2 text-[#52656D]">Header: <code>{Object.keys(headers).join(', ')}</code></p>
                )}
                {schema && <FieldList schema={schema} />}
              </details>
            );
          })}
        </section>
      </div>
    </details>
  );
}

export default function OpenApiPage() {
  const [searchParams] = useSearchParams();
  const active = endpointGroups.find((group) => group.path.slice(1) === searchParams.get('resource'));
  const requestExample = `curl "${window.location.origin}${basePath}/pengajuan?limit=25" \\\n  -H "Authorization: Bearer YOUR_API_KEY"`;

  return (
    <div className="min-h-screen bg-white text-[#172D36]">
      <header className="border-b border-[#DCE6E8] bg-[#F4F7F8]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 px-4 sm:px-8">
          <Link to="/" className={`${linkStyle} inline-flex min-h-11 items-center gap-2 text-sm font-medium`}>
            <ArrowLeft aria-hidden="true" size={16} />
            Kembali ke halaman masuk
          </Link>
          <a href={downloadUrl} download="openapi.yaml" className={`${linkStyle} inline-flex min-h-11 items-center gap-2 text-sm font-medium`}>
            <Download aria-hidden="true" size={16} />
            Unduh YAML
          </a>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-5 sm:px-8 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-10 md:py-9">
        <nav aria-label="Navigasi dokumentasi" className="md:sticky md:top-5 md:self-start">
          <Link to="/openapi" aria-current={active ? undefined : 'page'} className={`${linkStyle} flex min-h-11 items-center font-semibold`}>
            Panduan integrasi
          </Link>
          <p className="mt-2 mb-1 text-sm font-semibold">Referensi endpoint</p>
          <ul className="grid grid-cols-2 gap-x-2 md:block">
            {endpointGroups.map((group) => (
              <li key={group.path}>
                <Link
                  to={`?resource=${group.path.slice(1)}`}
                  aria-current={active === group ? 'page' : undefined}
                  className={`${linkStyle} flex min-h-11 items-center px-2 text-sm capitalize ${active === group ? 'bg-[#E5F3F0] font-semibold' : ''}`}
                >
                  {group.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <main className="min-w-0 border-t border-[#DCE6E8] pt-6 md:border-none md:pt-1">
          {active ? (
            <>
              <h1 className="text-3xl font-semibold tracking-tight capitalize">{active.name}</h1>
              <p className="mt-2 text-sm text-[#52656D]">Buka operasi untuk melihat parameter dan responsnya.</p>
              <div key={active.path} className="mt-5 divide-y divide-[#DCE6E8] border-y border-[#DCE6E8]">
                {active.operations.map((endpoint) => <EndpointDetails key={endpoint.id} endpoint={endpoint} />)}
              </div>
            </>
          ) : (
            <>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Dokumentasi OpenAPI</h1>
              <p className="mt-2 text-sm text-[#52656D]">API Integrasi Anggaran Sekolah · v{apiVersion} · OpenAPI {openApiVersion}</p>
              <section className="mt-7 border-t border-[#DCE6E8] pt-5">
                <h2 className="text-xl font-semibold">Mulai cepat</h2>
                <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed">
                  <li>Gunakan kunci integrasi dengan izin untuk resource dan operasi yang diperlukan.</li>
                  <li>Kirim kunci melalui header <code className="text-sm">Authorization: Bearer &lt;api_key&gt;</code>.</li>
                  <li>Coba permintaan baca berikut dengan mengganti <code className="text-sm">YOUR_API_KEY</code>.</li>
                </ol>
                <pre className="mt-4 overflow-x-auto rounded-xl bg-[#172D36] p-4 text-sm leading-6 text-white"><code>{requestExample}</code></pre>
              </section>
              <section className="mt-7 border-t border-[#DCE6E8] pt-5">
                <h2 className="text-xl font-semibold">Konvensi API</h2>
                <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
                  <li>Alamat dasar <code>{basePath}</code>. Permintaan dan respons menggunakan JSON jika memiliki isi.</li>
                  <li>Daftar mengembalikan <code>data</code> dan <code>next_cursor</code>. Gunakan cursor berikutnya untuk melanjutkan.</li>
                  <li>Sertakan <code>Idempotency-Key</code> untuk perubahan. Untuk PATCH dan DELETE, sertakan juga <code>If-Match</code> dari <code>ETag</code> respons detail.</li>
                </ul>
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
