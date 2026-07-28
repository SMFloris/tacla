export function markdown(text: string): string {
  const escapeHtml = (value: string): string =>
    value.replace(
      /[&<>"']/g,
      (char) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#039;',
        })[char]!,
    )

  let output = escapeHtml(text)
  const blocks: string[] = []

  output = output.replace(/```([\s\S]*?)```/g, (_, code: string) => {
    const token = `\u0000BLOCK${blocks.length}\u0000`
    blocks.push(`<pre><code>${code.trim()}</code></pre>`)
    return token
  })

  output = output.replace(/`([^`\n]+)`/g, '<code>$1</code>')

  output = output.replace(
    /\*\*(.+?)\*\*|__(.+?)__/g,
    (_, stars: string, underscores: string) => `<strong>${stars ?? underscores}</strong>`,
  )

  output = output.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')

  output = output.replace(
    /\[([^\]]+)]\((https?:\/\/[^)\s]+)\)/g,
    '$1 (<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>)',
  )

  output = output.replace(/\n/g, '<br>')

  blocks.forEach((block, index) => {
    output = output.replace(`\u0000BLOCK${index}\u0000`, block)
  })

  return output
}
