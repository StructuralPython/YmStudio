/** Line icons for the project pane's buttons (16 × 16, drawn in the text colour). */
const Svg = ({ d }: { d: string }) => (
  <svg className="pj-btn-ic" viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
export const BuildIcon = () => <Svg d="M4.5 2.8v10.4l8.2-5.2z" />;
export const AllIcon = () => <Svg d="M2.5 3.5v9l5-4.5z M8.5 3.5v9l5-4.5z" />;
export const FilePlusIcon = () => <Svg d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3 M8 7.5v4 M6 9.5h4" />;
export const FolderPlusIcon = () => <Svg d="M1.5 3.5a1 1 0 0 1 1-1h3.3l1.5 1.6h6.2a1 1 0 0 1 1 1v7.4a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1z M8 7v4 M6 9h4" />;
export const ConfigIcon = () => <Svg d="M8 5.6a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 1 0 0-4.8z M8 1.5v1.8 M8 12.7v1.8 M1.5 8h1.8 M12.7 8h1.8 M3.4 3.4l1.3 1.3 M11.3 11.3l1.3 1.3 M3.4 12.6l1.3-1.3 M11.3 4.7l1.3-1.3" />;
export const RefreshIcon = () => <Svg d="M13 8a5 5 0 1 1-1.5-3.6 M13 2.5v3h-3" />;
export const ProjectIcon = () => <Svg d="M2.5 2.5h7l3 3v8h-10z M5 8h6 M5 10.5h6 M5 5.5h3" />;
