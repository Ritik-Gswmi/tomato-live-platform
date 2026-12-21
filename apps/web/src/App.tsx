export default function App() {
  return (
    <main className="page">
      <section className="card" aria-labelledby="welcome-title">
        <div className="mark" aria-hidden="true">T</div>
        <p className="eyebrow">Food delivery, in real time</p>
        <h1 id="welcome-title" className="font-semibold tracking-tight">Tomato Live</h1>
        <p className="copy">
          Your customer experience starts here. Live order views will connect to
          the Tomato Live API as platform features are added.
        </p>
        <div className="status"><span /> Web app is running</div>
      </section>
    </main>
  );
}
