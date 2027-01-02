/** The one placeholder shown while a page's data arrives, shaped like a page: heading, then rows. */
export default function AdminLoading() {
  const block = (height: number, width: string, shade = 0.05) => ({ height, width, borderRadius: 8, background: `rgb(11 31 58 / ${shade})` });
  return (
    <div aria-hidden="true" style={{ display: 'grid', gap: 12 }}>
      <div style={block(32, '30%', 0.07)} />
      <div style={{ ...block(16, '45%'), marginBottom: 12 }} />
      {[0, 1, 2, 3, 4, 5].map((row) => (
        <div key={row} style={block(56, '100%', 0.04)} />
      ))}
    </div>
  );
}
