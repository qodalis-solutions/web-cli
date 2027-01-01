/** Text a command or a server supplied (labels, help, error messages), as one row: control characters and line breaks become a space. */
export function oneLine(text: string | null | undefined): string {
    return (text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ');
}
