# Rich-table copy for Outlook/Teams: VisiData's own gY copies plain text, which Outlook won't turn into a table.
import html
import os
import subprocess

from visidata import Sheet, vd

COPY_RICH = os.path.expanduser('~/.agents/skills/copy-rich-text/scripts/copy_rich.py')


@Sheet.api
def syscopy_rich_table(sheet, rows):
    if not os.path.exists(COPY_RICH):
        vd.fail(f'copy_rich.py not found: {COPY_RICH}')
    rows = list(rows) or list(sheet.rows)
    if not rows:
        vd.fail('sheet has no rows')
    cols = sheet.visibleCols
    cell = 'border:1px solid #999;padding:2px 6px;text-align:left'
    out = ['<table style="border-collapse:collapse">',
           '<tr>' + ''.join(f'<th style="{cell}">{html.escape(c.name)}</th>' for c in cols) + '</tr>']
    for row in rows:
        out.append('<tr>' + ''.join(
            f'<td style="{cell}">{html.escape(str(c.getDisplayValue(row)))}</td>' for c in cols) + '</tr>')
    out.append('</table>')
    result = subprocess.run(['python3', COPY_RICH, '-'], input='\n'.join(out),
                            text=True, capture_output=True)
    if result.returncode:
        vd.fail(f'rich copy failed: {result.stderr.strip()}')
    vd.status(f'copied {len(rows)} rows x {len(cols)} columns as a rich table')


Sheet.addCommand('gW', 'syscopy-rich-selected', 'syscopy_rich_table(onlySelectedRows)',
                 'copy selected rows, or all rows if none selected (visible columns), to system clipboard as a rich table for Outlook/Teams')
Sheet.addCommand('zW', 'syscopy-rich-row', 'syscopy_rich_table([cursorRow])',
                 'copy current row (visible columns) to system clipboard as a rich table for Outlook/Teams')
