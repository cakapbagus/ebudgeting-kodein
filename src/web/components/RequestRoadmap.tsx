import {
  buildRequestRoadmap,
  type RoadmapInput,
  type RoadmapStep,
} from '../lib/request-roadmap';

interface RequestRoadmapProps {
  request: RoadmapInput;
}

function StepIcon({ step, index }: { step: RoadmapStep; index: number }) {
  if (step.state === 'done') {
    return (
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#00645C] text-white shadow-xs"
      >
        <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M16.704 5.29a1 1 0 0 1 .006 1.414l-7.25 7.3a1 1 0 0 1-1.42 0l-3.75-3.77a1 1 0 1 1 1.42-1.41l3.04 3.057 6.54-6.585a1 1 0 0 1 1.414-.006Z"
            clipRule="evenodd"
          />
        </svg>
      </span>
    );
  }

  if (step.state === 'error') {
    return (
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#96252A] text-white ring-4 ring-red-100"
      >
        <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
          <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
        </svg>
      </span>
    );
  }

  if (step.state === 'warning') {
    return (
      <span
        aria-hidden="true"
        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white ring-4 ring-amber-100"
      >
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-30" />
        <span className="relative text-xs font-bold">!</span>
      </span>
    );
  }

  if (step.state === 'current') {
    return (
      <span
        aria-hidden="true"
        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[#00645C] bg-white text-[#00645C] ring-4 ring-[#00645C]/15"
      >
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00645C] opacity-20" />
        <span className="relative h-2.5 w-2.5 rounded-full bg-[#00645C]" />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#C6D4D9] bg-[#F7FAFB] text-xs font-semibold text-[#667D87]"
    >
      {index + 1}
    </span>
  );
}

function connectorClass(fromState: RoadmapStep['state'], toState: RoadmapStep['state']): string {
  if (toState === 'error') return 'bg-[#96252A]/50';
  if (fromState === 'done' && (toState === 'done' || toState === 'current' || toState === 'warning')) {
    return 'bg-[#00645C]';
  }
  return 'bg-[#D9E2E5]';
}

export function RequestRoadmap({ request }: RequestRoadmapProps) {
  const { steps } = buildRequestRoadmap(request);

  return (
    <section
      aria-label="Roadmap Proses Pengajuan"
      className="rounded-xl border border-[#D9E2E5] bg-white p-4"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#172D36]">Roadmap Proses Pengajuan</h2>
          <p className="text-xs text-[#475D68]">
            Alur bisnis dan posisi pengajuan saat ini
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#475D68]">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-[#00645C]" /> Selesai
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-[#00645C] bg-white" /> Aktif
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-[#D9E2E5]" /> Belum
          </span>
        </div>
      </div>

      {/* Mobile: Vertical timeline (< md) */}
      <ol className="space-y-0 md:hidden">
        {steps.map((step, idx) => {
          const next = steps[idx + 1];
          return (
            <li
              key={step.id}
              aria-current={step.isCurrent ? 'step' : undefined}
              className="relative flex gap-3 pb-5 last:pb-0"
            >
              {next && (
                <span
                  aria-hidden="true"
                  className={`absolute left-[15px] top-8 bottom-0 w-0.5 ${connectorClass(step.state, next.state)}`}
                />
              )}
              <StepIcon step={step} index={idx} />
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`text-sm font-semibold ${
                      step.state === 'upcoming'
                        ? 'text-[#667D87]'
                        : step.state === 'error'
                          ? 'text-[#96252A]'
                          : 'text-[#172D36]'
                    }`}
                  >
                    {step.label}
                  </span>
                  {step.isCurrent && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        step.state === 'error'
                          ? 'bg-red-100 text-[#96252A]'
                          : step.state === 'warning'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-[#00645C]/10 text-[#00645C]'
                      }`}
                    >
                      Posisi Sekarang
                    </span>
                  )}
                  {step.badge && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                      {step.badge}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#475D68]">{step.roleLabel}</p>
                {step.sublabel && (
                  <p className="mt-0.5 text-xs font-medium text-[#172D36]">{step.sublabel}</p>
                )}
                {step.completedAt && (
                  <p className="mt-0.5 text-[11px] text-[#667D87]">{step.completedAt}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {/* Desktop: Horizontal flowchart (md+) */}
      <ol className="hidden md:flex md:items-start md:justify-between">
        {steps.map((step, idx) => {
          const prev = steps[idx - 1];
          const next = steps[idx + 1];
          return (
            <li
              key={step.id}
              aria-current={step.isCurrent ? 'step' : undefined}
              className="relative flex flex-1 flex-col items-center text-center px-1"
            >
              {/* Connecting lines */}
              <div className="flex w-full items-center">
                <div
                  aria-hidden="true"
                  className={`h-0.5 flex-1 ${
                    prev ? connectorClass(prev.state, step.state) : 'bg-transparent'
                  }`}
                />
                <StepIcon step={step} index={idx} />
                <div
                  aria-hidden="true"
                  className={`h-0.5 flex-1 ${
                    next ? connectorClass(step.state, next.state) : 'bg-transparent'
                  }`}
                />
              </div>

              <div className="mt-2.5 flex flex-col items-center gap-0.5">
                {step.isCurrent && (
                  <span
                    className={`mb-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      step.state === 'error'
                        ? 'bg-red-100 text-[#96252A]'
                        : step.state === 'warning'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-[#00645C]/10 text-[#00645C]'
                    }`}
                  >
                    Posisi Sekarang
                  </span>
                )}
                <span
                  className={`text-xs font-semibold leading-snug ${
                    step.state === 'upcoming'
                      ? 'text-[#667D87]'
                      : step.state === 'error'
                        ? 'text-[#96252A]'
                        : 'text-[#172D36]'
                  }`}
                >
                  {step.label}
                </span>
                <span className="text-[11px] text-[#475D68]">{step.roleLabel}</span>
                {step.badge && (
                  <span className="mt-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                    {step.badge}
                  </span>
                )}
                {step.sublabel && (
                  <span className="mt-0.5 text-[11px] font-medium text-[#172D36]">
                    {step.sublabel}
                  </span>
                )}
                {step.completedAt && (
                  <span className="text-[10px] text-[#667D87]">{step.completedAt}</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
