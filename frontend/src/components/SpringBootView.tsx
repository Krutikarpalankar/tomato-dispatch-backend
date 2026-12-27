import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';

interface SpringFileEntry {
  path: string;
  size: number;
}

const HIGHLIGHTS = [
  { task: '1. Offer expiry & retry', file: 'src/main/java/com/tomato/dispatch/service/DispatchService.java' },
  { task: '2. Redis GEO & 60s offline', file: 'src/main/java/com/tomato/dispatch/service/RiderGeoService.java' },
  { task: '3. Async dispatch queue', file: 'src/main/java/com/tomato/dispatch/service/DispatchQueueService.java' },
  { task: '4. ETA & live SSE tracking', file: 'src/main/java/com/tomato/dispatch/service/EtaService.java' },
  { task: '5. Gemini AI support', file: 'src/main/java/com/tomato/dispatch/service/AiSupportService.java' },
  { task: '6. MySQL 8 Flyway schema', file: 'src/main/resources/db/migration/V1__init_schema.sql' },
];

export function SpringBootView() {
  const [files, setFiles] = useState<SpringFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('pom.xml');
  const [content, setContent] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/spring-boot/files');
        if (res.ok) {
          const json = (await res.json()) as { files: SpringFileEntry[] };
          setFiles(json.files);
          if (json.files.length > 0 && !json.files.some((f) => f.path === 'pom.xml')) {
            setSelectedPath(json.files[0].path);
          }
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!selectedPath) return;
    let active = true;
    (async () => {
      const res = await fetch(`/api/spring-boot/file?path=${encodeURIComponent(selectedPath)}`);
      if (res.ok) {
        const json = (await res.json()) as { content: string };
        if (active) setContent(json.content);
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedPath]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedPath.split('/').pop() || 'file.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Banner explaining runtime + task mapping */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Java 17 + Spring Boot 3.3 Backend (`spring-boot-backend/`)
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">
              All 6 AccioJob Round 2 tasks plus the MySQL 8 Flyway migration, Redis GEO, delayed retry queue, pessimistic locking (`SELECT ... FOR UPDATE`), HMAC webhook verifier, and Docker Compose stack are generated below. Since this preview runtime runs Node.js without Java/Maven, the interactive tabs continue running live while you copy or push `spring-boot-backend/` into your `tomato-dispatch-backend` repo.
            </p>
          </div>
          <div className="font-mono text-xs text-slate-500 tabular-nums">
            {files.length} project files
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {HIGHLIGHTS.map((h) => (
            <button
              key={h.file}
              onClick={() => setSelectedPath(h.file)}
              className={`rounded-md border px-3 py-2 text-left text-xs transition-colors ${
                selectedPath === h.file
                  ? 'border-red-300 bg-red-50 text-red-900'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="font-medium">{h.task}</div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                {h.file.split('/').pop()}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Split-pane file tree & code viewer */}
      <div className="grid grid-cols-1 overflow-hidden rounded-lg border border-slate-200 bg-white lg:grid-cols-4">
        <div className="border-b border-slate-200 lg:col-span-1 lg:border-b-0 lg:border-r">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] font-semibold text-slate-600">
            spring-boot-backend/
          </div>
          <div className="max-h-[560px] divide-y divide-slate-100 overflow-y-auto">
            {loading ? (
              <div className="p-4 text-xs text-slate-400">Loading files...</div>
            ) : (
              files.map((f) => {
                const active = selectedPath === f.path;
                const short = f.path.replace(/^src\/main\/java\/com\/tomato\/dispatch\//, 'java/');
                return (
                  <button
                    key={f.path}
                    onClick={() => setSelectedPath(f.path)}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[11px] transition-colors ${
                      active
                        ? 'bg-red-50 font-medium text-red-700'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    <span className="truncate font-mono">{short}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="flex flex-col lg:col-span-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
            <span className="truncate font-mono text-xs font-medium text-slate-800">{selectedPath}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => void handleCopy()}
                className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                onClick={handleDownload}
                className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3 w-3" />
                Download
              </button>
            </div>
          </div>
          <pre className="max-h-[560px] flex-1 overflow-auto bg-slate-950 p-4 font-mono text-[11.5px] leading-relaxed text-slate-200">
            <code>{content || 'Select a file to inspect.'}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
