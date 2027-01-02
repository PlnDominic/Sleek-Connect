'use client';

export default function AdminError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main style={{ margin: '0 auto', maxWidth: 720, padding: '72px 24px', textAlign: 'center' }}>
      <h1>This page didn’t load</h1>
      <p style={{ color: '#5f6368', lineHeight: 1.7 }}>If it keeps happening, tell an administrator.</p>
      <button type="button" onClick={reset} style={{ background: '#202124', border: 0, borderRadius: 999, color: '#fff', cursor: 'pointer', fontWeight: 700, marginTop: 24, padding: '13px 22px' }}>Try again</button>
    </main>
  );
}
