import { PendingLink } from './components/pending-link';

/**
 * A page or record that is not there - a mistyped or cut-short link, or a case number that
 * does not exist. Inside the frame, with the way back, rather than Next's plain 404.
 */
export default function NotFound() {
  return (
    <main className="shell">
      <section className="error">
        <h2>That page is not in the register</h2>
        <p>
          The link may be cut short or mistyped, or the record it points to does not exist. The
          lists below lead to everything that does.
        </p>
        <p className="error-links">
          <PendingLink href="/">Dashboard</PendingLink>
          <PendingLink href="/cases">Cases</PendingLink>
          <PendingLink href="/rti">RTI</PendingLink>
        </p>
      </section>
    </main>
  );
}
