/**
 * Komponen Honeypot tersembunyi untuk formulir publik/autentikasi.
 * Manusia dan pembaca layar tidak melihat/memfokuskan input ini; bot yang mengisinya akan ditolak server.
 */
export function HoneypotField({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed -left-[9999px] top-0 h-0 w-0 overflow-hidden opacity-0"
    >
      <label htmlFor="hp-website">Website</label>
      <input
        id="hp-website"
        name="website"
        type="text"
        tabIndex={-1}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
