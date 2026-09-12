import type { HTMLAttributes, ReactNode } from "react";

type SettingsSectionProps = Omit<HTMLAttributes<HTMLElement>, "title"> & {
  description?: ReactNode;
  headingActions?: ReactNode;
  title?: ReactNode;
};

export function SettingsSection({ children, className = "", description, headingActions, title, ...props }: SettingsSectionProps) {
  const classes = ["settingsSection", className].filter(Boolean).join(" ");
  const headingClasses = ["settingsSectionHeading", description ? "hasDescription" : ""].filter(Boolean).join(" ");
  return (
    <section className={classes} {...props}>
      {title && (
        <div className={headingClasses}>
          {description ? (
            <div className="settingsSectionHeadingCopy">
              <h2>{title}</h2>
              <p className="settingsDescription">{description}</p>
            </div>
          ) : <h2>{title}</h2>}
          {headingActions}
        </div>
      )}
      {children}
    </section>
  );
}
