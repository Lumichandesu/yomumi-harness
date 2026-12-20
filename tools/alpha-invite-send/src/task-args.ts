/** Quote arguments for a PowerShell Scheduled Task action string. Keep in sync with Quote-TaskArg in Register-AlphaInviteSendTask.ps1. */
export function quoteTaskArg(value: string): string {
  // Backtick is PowerShell's escape character; escape it before $ and ".
  const escaped = value.replace(/`/g, "``").replace(/\$/g, "`$").replace(/"/g, '`"');
  if (value.length === 0 || /[\s"`$]/.test(value)) {
    return `"${escaped}"`;
  }
  return value;
}

export function joinTaskArguments(parts: readonly string[]): string {
  return parts.map(quoteTaskArg).join(" ");
}
