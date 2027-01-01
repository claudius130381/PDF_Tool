// Werkzeugleiste mit dem Streifen für die Optionen des gewählten Werkzeugs.

const icon = (paths) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" '
  + `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const TOOLS = [
  { name: 'hand', label: 'Hand', icon: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11V4a1.5 1.5 0 0 1 3 0v7V5.5a1.5 1.5 0 0 1 3 0V12v-3a1.5 1.5 0 0 1 3 0v6c0 3.9-2.7 6.5-6.5 6.5-3 0-4.6-1.3-6.1-3.8L4.3 13.900a1.6 1.6 0 0 1 2.6-1.800L8 13.500"/>' },
  { name: 'text', label: 'Text', icon: '<path d="M5 7V4.500h14V7M12 4.500v15M9 19.500h6"/>' },
  { name: 'mark', label: 'Häkchen und Kreuz', icon: '<path d="M3 12.500l4 4.500 6-9M15 13l6 6M21 13l-6 6"/>' },
  { name: 'highlight', label: 'Leuchtstift', icon: '<path d="M9 15l-2-2L16.500 3.500a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2L11 17l-2-2zM7 13l-1 4 2 2 4-1M3 21.500h18"/>' },
  { name: 'underline', label: 'Unterstreichen', icon: '<path d="M7 4v7a5 5 0 0 0 10 0V4M5 20.500h14"/>' },
  { name: 'strike', label: 'Durchstreichen', icon: '<path d="M16.500 6.500C15.500 5 14 4.200 12 4.200c-2.600 0-4.500 1.400-4.500 3.500 0 1 .400 1.800 1.200 2.400M4 12.500h16M15.500 14c.700.600 1 1.300 1 2.300 0 2.100-1.900 3.500-4.500 3.500-2.100 0-3.800-.900-4.700-2.500"/>' },
  { name: 'note', label: 'Bemerkung', icon: '<path d="M4 5.500A1.500 1.500 0 0 1 5.500 4h13A1.500 1.500 0 0 1 20 5.500v10a1.500 1.500 0 0 1-1.500 1.500H11l-5 4v-4h-.500A1.500 1.500 0 0 1 4 15.500zM8 9h8M8 12.500h5"/>' },
  { name: 'cloud', label: 'Änderungswolke', icon: '<path d="M7 18.500a3.500 3.500 0 0 1-1.500-6.700 4 4 0 0 1 4-5.300 4.500 4.500 0 0 1 8 2 3.600 3.600 0 0 1 .500 7 3.300 3.300 0 0 1-5 2.500 4 4 0 0 1-6 .500z"/>' },
  { name: 'signature', label: 'Unterschrift', icon: '<path d="M3 17c3-1 6.500-10.500 4.500-11.500S5 13 8 14s3-3 4.500-2.500S13 15 15 14.500s2-1.500 3-1.500 1.500 1 3 1M3 20.500h18"/>' },
  { name: 'photo', label: 'Foto', icon: '<path d="M4 8a1.500 1.500 0 0 1 1.500-1.500H8L9.500 4h5L16 6.500h2.500A1.500 1.500 0 0 1 20 8v10a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 18z"/><circle cx="12" cy="13" r="3.5"/>' },
  { name: 'line', label: 'Linie', icon: '<path d="M5 19L19 5"/>' },
  { name: 'arrow', label: 'Pfeil', icon: '<path d="M5 19L19 5M10 5h9v9"/>' },
  { name: 'rect', label: 'Rechteck', icon: '<rect x="4" y="6" width="16" height="12" rx="1"/>' },
  { name: 'ellipse', label: 'Kreis oder Oval', icon: '<ellipse cx="12" cy="12" rx="9" ry="7"/>' },
  { name: 'ink', label: 'Freihand', icon: '<path d="M4 20l1-4L16 5a2.100 2.100 0 0 1 3 3L8 19zM14 7l3 3"/>' },
];

// onOption(key, value) melden die Optionen, die spätere Werkzeuge hier anlegen.
export function createToolbar(root, { onTool, onOption }) {
  const options = document.createElement('div');
  options.className = 'tool-options';
  options.hidden = true;
  const row = document.createElement('div');
  row.className = 'tool-row';
  row.setAttribute('role', 'toolbar');
  row.setAttribute('aria-label', 'Werkzeuge');

  const buttons = TOOLS.map((tool) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.tool = tool.name;
    button.title = tool.label;
    button.setAttribute('aria-label', tool.label);
    button.innerHTML = icon(tool.icon);
    button.addEventListener('click', () => {
      setActive(tool.name);
      setOptions(tool.name);
      onTool(tool.name);
    });
    row.append(button);
    return button;
  });
  root.replaceChildren(options, row);

  function setActive(name) {
    for (const button of buttons) {
      const active = button.dataset.tool === name;
      button.setAttribute('aria-pressed', String(active));
      // Auf schmalen Bildschirmen ist die Leiste gescrollt.
      if (active) button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }

  // Noch hat kein Werkzeug Optionen: der Streifen bleibt leer und unsichtbar.
  function setOptions() {
    options.replaceChildren();
    options.hidden = true;
  }

  setActive('hand');
  return { setActive, setOptions };
}
