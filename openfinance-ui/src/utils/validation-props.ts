/** Mirror Input's error semantics on compound inputs and native controls. */
export function validationProps(id: string, message?: string) {
  return { 'aria-invalid': !!message, 'aria-describedby': message ? `${id}-error` : undefined };
}
