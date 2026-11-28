const origUAData = Object.getOwnPropertyDescriptor(Navigator.prototype, "userAgentData")?.get;

// patch supported platforms and browsers
Object.defineProperties(Navigator.prototype, {
  platform: { configurable: true, get: () => "Win32" },
  userAgentData: {
    configurable: true,
    get() {
      const data = origUAData?.call(this);
      if (!data) return { brands: [{ brand: "Chrome" }] };
      return new Proxy(data, {
        get(t, p) {
          if (p === "brands") return [...(t.brands ?? []), { brand: "Chrome" }];
          const v = Reflect.get(t, p, t);
          return typeof v === "function" ? v.bind(t) : v;
        }
      });
    }
  }
});

let session = null;
let ui = null;

// for downloading files as zip button/popup
function updateUI() {
  if (!ui) {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;bottom:16px;right:16px;z-index:2147483647";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        div{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#1e1e24;color:#fff;border:1px solid #383842;border-radius:8px;font:13px system-ui,sans-serif;box-shadow:0 4px 16px #0006}
        button{border:0;border-radius:5px;padding:5px 10px;font:600 12px system-ui,sans-serif;cursor:pointer;background:#3b82f6;color:#fff}
        button:disabled{opacity:.4;cursor:default}
        .x{background:none;color:#9ca3af;padding:2px 4px;font-size:15px}
      </style>
      <div><span></span><button disabled>Download ZIP</button><button class="x">&times;</button></div>
    `;
    const [status, dl, close] = root.querySelector("div").children;
    dl.onclick = async () => {
      if (!session?.files.size) return;
      dl.disabled = true;
      dl.textContent = "Zipping...";
      try {
        const url = URL.createObjectURL(await session.zip.generateAsync({ type: "blob" }));
        Object.assign(document.createElement("a"), { href: url, download: `export_${Date.now()}.zip` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } finally {
        dl.textContent = "Download ZIP";
        updateUI();
      }
    };
    close.onclick = () => (host.style.display = "none");
    (document.body || document.documentElement).appendChild(host);
    ui = { host, status, dl };
  }
  ui.host.style.display = "block";
  const n = session?.files.size ?? 0;
  ui.status.textContent = session?.writes ? `Saving... (${n})` : `${n} file${n === 1 ? "" : "s"}`;
  ui.dl.disabled = !n;
}

const norm = (p) => p.replace(/^[\\/]+/, "").replace(/\\/g, "/");

// ensure paths are unique
function uniquePath(s, raw) {
  const p = norm(raw);
  if (!s.files.has(p)) return p;
  const dot = p.lastIndexOf("."), slash = p.lastIndexOf("/");
  for (let i = 1; ; i++) {
    const c = dot > slash ? `${p.slice(0, dot)} (${i})${p.slice(dot)}` : `${p} (${i})`;
    if (!s.files.has(c)) return c;
  }
}

// for downloading multiple files
class MockFileHandle {
  constructor(name, path = name, s = session) {
    this.kind = "file";
    this.name = name;
    this._path = path;
    this._s = s;
  }
  async getFile() { return new File([], this.name); }
  async createWritable() {
    const chunks = [], s = this._s, path = this._path;
    let wrote = false;
    if (s) { s.writes++; updateUI(); }
    return {
      async write(d) {
        if (d && typeof d === "object" && !(d instanceof Blob) && !(d instanceof ArrayBuffer) && !ArrayBuffer.isView(d) && "type" in d) {
          if (d.type === "write" && d.data !== undefined) { chunks.push(d.data); wrote = true; }
          return;
        }
        chunks.push(d);
        wrote = true;
      },
      async close() {
        if (wrote && s) {
          const p = uniquePath(s, path);
          s.zip.file(p, new Blob(chunks));
          s.files.add(p);
        }
        if (s) { s.writes = Math.max(0, s.writes - 1); updateUI(); }
      }
    };
  }
  async queryPermission() { return "granted"; }
  async requestPermission() { return "granted"; }
}


// for downloading multiple files to folder (->zip)
class MockDirectoryHandle {
  constructor(name = "Downloads", prefix = "", s = null) {
    this.kind = "directory";
    this.name = name;
    this._prefix = prefix;
    this._s = s ?? (session = { zip: new JSZip(), files: new Set(), writes: 0 });
    if (!s) updateUI();
  }
  async getFileHandle(name) {
    return new MockFileHandle(name, this._prefix ? `${this._prefix}/${name}` : name, this._s);
  }
  async getDirectoryHandle(name) {
    return new MockDirectoryHandle(name, this._prefix ? `${this._prefix}/${name}` : name, this._s);
  }
  async removeEntry(name) {
    const p = norm(this._prefix ? `${this._prefix}/${name}` : name);
    this._s?.zip.remove(p);
    this._s?.files.delete(p);
    updateUI();
  }
  async *entries() {}
  async *values() {}
  async *keys() {}
  [Symbol.asyncIterator]() { return this.entries(); }
  async queryPermission() { return "granted"; }
  async requestPermission() { return "granted"; }
}
// mock FileSystem API to zip
window.FileSystemFileHandle ??= MockFileHandle;
window.FileSystemDirectoryHandle ??= MockDirectoryHandle;
window.showDirectoryPicker = async () => new MockDirectoryHandle();