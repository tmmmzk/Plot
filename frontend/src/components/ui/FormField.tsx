import { type HTMLAttributes, type ReactNode, useId } from "react";
import { cx } from "../../lib/cx";

type FormFieldProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  children: (controlId: string) => ReactNode;
  label: ReactNode;
};

export function FormField({ children, className = "", label, ...props }: FormFieldProps) {
  const controlId = useId();
  const classes = cx("formField", className);
  return (
    <div className={classes} {...props}>
      <label className="formFieldLabel" htmlFor={controlId}>{label}</label>
      {children(controlId)}
    </div>
  );
}
