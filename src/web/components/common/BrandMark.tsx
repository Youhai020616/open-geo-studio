export function BrandMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" className="fill-primary-600 dark:fill-primary-500" />
      <circle cx="16" cy="16" r="8.25" stroke="white" strokeWidth="2" />
      <path
        d="M16 7.75V24.25M7.75 16H24.25"
        stroke="white"
        strokeOpacity="0.65"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="16" cy="16" r="2.75" className="fill-emerald-400" />
    </svg>
  );
}
