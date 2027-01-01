// Beim Löschen, Umsortieren und Drehen bleibt die Seite stehen, an der man ist.

// section: der Abschnitt der aktuellen Seite. Vor dem Umbau aufrufen, das
// Ergebnis danach. Ist die Seite weg, zeigt show(Abschnitt) ihre Nachbarin:
// die nächste, sonst die vorige.
export function keepPlace(container, section, show) {
  if (!section) return () => {};
  const sections = [...section.parentNode.children];
  const from = sections.indexOf(section);
  const top = () => section.getBoundingClientRect().top - container.getBoundingClientRect().top;
  const before = top();
  return () => {
    if (section.isConnected) {
      container.scrollTop += top() - before;
      return;
    }
    const neighbour = sections.slice(from + 1).find((other) => other.isConnected)
      ?? sections.slice(0, from).findLast((other) => other.isConnected);
    if (neighbour) show(neighbour);
  };
}
