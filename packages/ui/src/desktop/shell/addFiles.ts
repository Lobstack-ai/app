/** The system's own file picker. Nothing is uploaded anywhere: the files are copied into a folder here. */
export function pickOwn(then: (files: File[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.onchange = () => then([...(input.files ?? [])]);
  input.click();
}
