const paths = {
  upload: 'M12 16V4m0 0 4 4m-4-4L8 8M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
  download: 'M12 4v12m0 0 4-4m-4 4-4-4M4 18v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1',
  csv: 'M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm7 0v5h5',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zm9 2-3.5-3.5',
  save: 'M5 4h11l3 3v13H5V4zm3 0v6h8V4M8 20v-6h8v6',
  reset: 'M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5',
  trash: 'M5 7h14M9 7V5h6v2m-8 0 1 13h8l1-13',
  sheet: 'M7 3h7l5 5v13H7V3zm7 0v5h5M9 13h6M9 17h6',
}

export default function Icon({ name, className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={paths[name] || paths.sheet} />
    </svg>
  )
}
