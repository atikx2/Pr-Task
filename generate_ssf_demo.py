"""Generate a clearly marked sample admit card. Requires reportlab and pypdfium2 + Pillow."""
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, Color
from reportlab.lib.pagesizes import A4
import pypdfium2

W, H = A4
OUT = 'SSF_Atik_Hasan_Demo'
c = canvas.Canvas(OUT + '.pdf', pagesize=A4)
c.setTitle('SSF Admit Card - Demo - Md. Atik Hasan')
c.setAuthor('Sample document')
black = HexColor('#171717'); gray = HexColor('#dedede'); line = HexColor('#777777')
green = HexColor('#006448'); yellow = HexColor('#ffdc21')

def text(x, y, value, size=9, font='Helvetica', color=black):
    c.setFont(font, size); c.setFillColor(color); c.drawString(x, H-y-size, value)

def centered(x, y, value, size=9, font='Helvetica', color=black):
    c.setFont(font, size); c.setFillColor(color); c.drawCentredString(x, H-y-size, value)

def rect(x, y, width, height, fill=None, stroke=None):
    if fill: c.setFillColor(fill)
    if stroke: c.setStrokeColor(stroke); c.setLineWidth(.6)
    c.rect(x, H-y-height, width, height, fill=int(fill is not None), stroke=int(stroke is not None))

def rule(x1, y1, x2, y2, color=line, width=.6):
    c.setStrokeColor(color); c.setLineWidth(width); c.line(x1, H-y1, x2, H-y2)

left, right = 37, W-37
width = right-left
# Main frame and recruitment banner, inspired by the user-provided example.
rect(left, 29, width, 729, None, line)
rect(left, 29, width, 57, green)
c.drawImage('assets/ssf-logo.png', left+6, H-82, width=48, height=48, mask='auto')
text(left+62, 45, 'Special Security Force Recruitment', 17, 'Helvetica', yellow)
text(left+63, 67, 'BANGLADESH  /  SAMPLE DESIGN', 7, 'Helvetica-Bold', HexColor('#d7ece0'))
centered(W/2, 96, 'ADMIT CARD', 14, 'Helvetica-Bold')
centered(W/2, 114, 'Post: Not specified', 9)
# Prominent, permanent disclaimer alongside logo and on printed version.
rect(left+13, 135, width-26, 24, HexColor('#fff8db'), HexColor('#dfcd8b'))
centered(W/2, 141, 'DEMO / SAMPLE ONLY - NOT VALID FOR ANY EXAMINATION', 9, 'Helvetica-Bold', HexColor('#805c00'))
# Simple two-row information table
x0=left+13; x1=right-13; tw=x1-x0
rect(x0, 169, tw, 38, None, line)
rect(x0, 169, 66, 19, gray, line); rect(x0+269,169,57,19,gray,line)
rect(x0, 188, 66, 19, gray, line); rect(x0+269,188,57,19,gray,line)
rule(x0+269,169,x0+269,207); rule(x0+326,169,x0+326,207)
text(x0+4,174,'User ID',8); text(x0+71,174,'Not provided',8)
text(x0+273,174,'Roll No.',8); text(x0+331,174,'Not provided',8)
text(x0+4,193,'Exam Center',8); text(x0+71,193,'Not provided',8)
text(x0+273,193,'Exam Date',8); text(x0+331,193,'Not provided',8)
# Candidate fields
fields=[("Applicant's Name",'MD. ATIK HASAN'),('Birth Certificate No.','Not provided'),("Applicant's NID",'Not provided'),("Father's Name",'MD. ABDULLA SARDAR'),("Father's NID",'Not provided'),("Mother's Name",'MOST SHIRIN AKTHER'),("Mother's NID",'Not provided'),('Date of Birth','Not provided'),('Gender','Not provided'),('Nationality','Not provided')]
for i,(label,value) in enumerate(fields):
    y=218+i*21
    text(x0+4,y,label,9,'Helvetica-Bold'); text(x0+142,y,':',9); text(x0+156,y,value,9)
# Placeholder photo, no real portrait.
px=right-119; py=220; pw=105; ph=118
rect(px,py,pw,ph,HexColor('#e9edf0'),HexColor('#a7afb3'))
c.setFillColor(HexColor('#9eabb1'));c.circle(px+pw/2,H-(py+38),17,stroke=0,fill=1)
c.ellipse(px+20,H-(py+99),px+85,H-(py+59),stroke=0,fill=1)
rect(px,py+99,pw,19,HexColor('#dce3e6'))
centered(px+pw/2,py+104,'DEMO PHOTO',8,'Helvetica-Bold',HexColor('#52656c'))
# Additional fields - deliberately not inventing sensitive personal details.
text(x0+4,438,'Criminal case / service / medical details',8.5,'Helvetica-Bold')
text(x0+225,438,':   Not provided',8.5)
text(x0+4,458,'Height',8.5,'Helvetica-Bold'); text(x0+80,458,':   Not provided',8.5)
text(x0+238,458,'Weight',8.5,'Helvetica-Bold'); text(x0+307,458,':   Not provided',8.5)
text(x0+4,477,'Marital status',8.5,'Helvetica-Bold'); text(x0+80,477,':   Not provided',8.5)
# Address and education boxes.
rect(x0,501,tw,18,gray,line); text(x0+4,505,'Permanent Address',9,'Helvetica-Bold')
rect(x0,519,tw,27,None,line)
text(x0+4,526,'Address:',9,'Helvetica-Bold'); text(x0+52,526,'Raghunathpur, Gaibandha Sadar',9)
rect(x0,554,tw,18,gray,line); text(x0+4,558,'Educational Information',9,'Helvetica-Bold')
rect(x0,572,tw,37,None,line)
colwidth=tw/5
for i in range(1,5):rule(x0+colwidth*i,572,x0+colwidth*i,609)
for i,lab in enumerate(['Exam Name','Group','Board','Passing Year','GPA']):
    centered(x0+colwidth*(i+.5),577,lab,8,'Helvetica-Bold')
    centered(x0+colwidth*(i+.5),593,'Not provided',7.5)
# Explicit demo message rather than a fabricated declaration or QR code.
text(x0,626,'This is a demonstration layout only. No information here confirms an application,',8.5)
text(x0,640,'exam schedule, eligibility, or official recruitment notice.',8.5)
text(x0,661,'NOTE: Check the official recruitment notice for genuine examination information.',8.5,'Helvetica-Bold')
centered(W/2,687,'*** Do not give money to anybody for recruitment ***',9,'Helvetica-Bold')
rect(x0,712,95,29,HexColor('#f1f1f1'),line)
centered(x0+47.5,721,'NO QR / DEMO',8,'Helvetica-Bold',HexColor('#666666'))
text(right-164,721,'SAMPLE - NOT OFFICIAL',8,'Helvetica-Bold',HexColor('#9c2b2b'))
# Watermark ensures the supplied emblem and design cannot be mistaken for a real card.
c.saveState(); c.translate(W/2,H-388); c.rotate(35); c.setFillColor(Color(.75,.13,.13,alpha=.12));c.setFont('Helvetica-Bold',54);c.drawCentredString(0,0,'DEMO / SAMPLE');c.restoreState()
c.showPage();c.save()
# Render the same PDF page as a portable image.
pdf=pypdfium2.PdfDocument(OUT+'.pdf')
pdf[0].render(scale=2).to_pil().save(OUT+'.png')
