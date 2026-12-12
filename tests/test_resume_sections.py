"""Regression cases for custom headings, wrapped evidence and source preservation."""

from datetime import date

import pytest

from app.parser import parse_resume, section_heading
from app.skills import canonical

AS_OF = date(2026, 12, 12)


def skill(resume, name):
    return next(item for item in resume.skills if item.skill == canonical(name))


@pytest.mark.parametrize(
    "heading",
    [
        "TECHNICAL INTERNSHIPS",
        "Paid-Client Software Development",
        "Selected Data Analytics & Dashboard Projects",
        "ADDITIONAL AI & DATA INTELLIGENCE PROJECTS",
        "Academic Machine Learning Projects",
    ],
)
def test_custom_headings_recognise_practical_evidence(heading):
    resume = parse_resume(
        f"Casey Blake\ncasey@example.com\nTECHNICAL SKILLS\nPython\n{heading}\n"
        "Built an operational platform with\nPython and SQL for reporting.",
        [],
        AS_OF,
    )
    assert skill(resume, "SQL").status == "evidenced"
    assert skill(resume, "Python").status == "evidenced"
    assert [e.line for e in skill(resume, "SQL").evidence] == [6, 7]


def test_wrapped_excel_and_internship_dates():
    text = (
        "Casey Blake\ncasey@example.com\nTECHNICAL SKILLS\nExcel, Python, SQL\n"
        "PAID-CLIENT SOFTWARE DEVELOPMENT\n"
        "• Delivered a management platform with searchable registers,\n"
        "operational dashboards and Excel reporting.\n"
        "TECHNICAL INTERNSHIPS\nData Intern | Mar-May 2026\n"
        "• Analysed engineering records using Python and SQL\nfor analytical reporting.\n"
        "SELECTED DATA ANALYTICS & DASHBOARD PROJECTS\n"
        "• Built a dashboard using\nPython and SQL.\n"
        "RESEARCH PUBLICATIONS\n2020 - 2024\n"
        "CERTIFICATIONS & TECHNICAL LEARNING\nPython for Data Science\n"
        "UNFAMILIAR HEADING\nMyToolKit"
    )
    resume = parse_resume(text, ["MyToolKit"], AS_OF)
    assert skill(resume, "Excel").status == "evidenced"
    assert skill(resume, "SQL").status == "evidenced"
    assert skill(resume, "MyToolKit").status == "mentioned"
    assert resume.experience_months == 3
    assert resume.extracted_text == text


@pytest.mark.parametrize(
    "body,python,sql",
    [
        ("• Built Python tools.\n• SQL", "evidenced", "mentioned"),
        ("• No experience with\nPython or SQL.", "negated", "negated"),
        ("• Currently learning\nPython and SQL.", "learning", "learning"),
        ("• Currently learning Python using SQL.", "learning", "learning"),
        ("• Built Python tools\n\nSQL", "evidenced", "mentioned"),
        ("• Built Python tools.\nCERTIFICATIONS\nSQL", "evidenced", "mentioned"),
    ],
)
def test_continuations_preserve_markers_and_respect_boundaries(body, python, sql):
    resume = parse_resume(f"Casey Blake\ncasey@example.com\nPROJECTS\n{body}", [], AS_OF)
    assert skill(resume, "Python").status == python
    assert skill(resume, "SQL").status == sql


def test_inline_headings_and_certification_mentions():
    resume = parse_resume(
        "Casey Blake\ncasey@example.com\nSkills: Python, SQL\n"
        "Certifications & Technical Learning\nMicrosoft Power BI certification\n"
        "Selected Analytics Projects\nAnalysed sales data using SQL.",
        [],
        AS_OF,
    )
    assert skill(resume, "Python").status == "mentioned"
    assert skill(resume, "SQL").status == "evidenced"
    assert skill(resume, "Power BI").status == "mentioned"


def test_custom_heading_keywords_in_sentences_do_not_create_employment():
    resume = parse_resume(
        "Casey Blake\ncasey@example.com\nEDUCATION\n"
        "Completed internships with Python projects at college.\n2020 - 2024",
        [],
        AS_OF,
    )
    assert resume.experience_months == 0


def test_all_matching_occurrences_are_retained_without_three_line_cap():
    resume = parse_resume("Casey Blake\ncasey@example.com\nSKILLS\n" + "Python.\n" * 5, [], AS_OF)
    assert len(skill(resume, "Python").evidence) == 5


@pytest.mark.parametrize(
    "heading,expected",
    [
        ("Selected Professional Experience", "experience"),
        ("Advanced Technical Skills", "skills"),
        ("Professional Certifications", "certifications"),
        ("Professional Education", "education"),
        ("Career Profile", "summary"),
        ("Research Publications", "other"),
        ("Technical Recognition", "other"),
        ("Built projects for clients.", None),
        ("An unusually long sentence " * 8, None),
        ("one two three four five six seven eight nine ten eleven twelve projects", None),
        ("Unrecognised title", None),
    ],
)
def test_heading_families_and_sentence_rejection(heading, expected):
    assert section_heading(heading) == expected


def test_contact_urls_do_not_hide_valid_work_evidence():
    resume = parse_resume(
        "CASEY BLAKE\ncasey@example.com\nPROJECTS\n"
        "Built Python services: https://example.com/python\n"
        "No Java experience.\nCERTIFICATIONS\nSQL certificate",
        [],
        AS_OF,
    )
    assert resume.name == "CASEY BLAKE"
    assert skill(resume, "Python").status == "evidenced"
    assert skill(resume, "Java").status == "negated"
    assert skill(resume, "SQL").status == "mentioned"


def test_wrapped_employment_dates_and_project_date_boundary():
    resume = parse_resume(
        "Casey Blake\ncasey@example.com\nTechnical Internships\n"
        "Example Labs | Jan 2024 -\nMar 2024\n"
        "Built Python services.\nSelected Analytics Projects\n2020 - 2024\n"
        "Built SQL queries.",
        [],
        AS_OF,
    )
    assert resume.experience_months == 3
    assert "Jan 2024 - Mar 2024" in resume.employment[0].evidence.text


def test_title_line_skills_and_unsectioned_content_are_still_detected():
    resume = parse_resume(
        "Casey Blake\nPython Developer\ncasey@example.com\nBuilt SQL tools.",
        [],
        AS_OF,
    )
    assert skill(resume, "Python").status == "mentioned"
    assert skill(resume, "SQL").status == "mentioned"


def test_wrapped_multiword_alias_and_pdf_review_warning():
    resume = parse_resume(
        "Casey Blake\ncasey@example.com\nPROJECTS\n"
        "• Developed a dashboard with Power\nBI.\n"
        "CERTIFICATIONS & TECHNICAL LEARNING\nMicrosoft\nExcel certification",
        [],
        AS_OF,
        "pdf",
    )
    assert skill(resume, "Power BI").status == "evidenced"
    assert skill(resume, "Excel").status == "mentioned"
    assert any("text inside images" in warning for warning in resume.warnings)


def test_pdf_to_score_and_json_roundtrip_with_custom_sections():
    import io

    from reportlab.pdfgen.canvas import Canvas

    from app.documents import extract_document
    from app.models import Job, Requirement
    from app.service import analyze
    from app.storage import dump_report, load_report

    stream = io.BytesIO()
    canvas = Canvas(stream)
    surface = canvas.beginText(40, 800)
    for line in (
        "CASEY BLAKE",
        "casey@example.com",
        "TECHNICAL SKILLS",
        "Excel, SQL, Python",
        "PAID-CLIENT SOFTWARE DEVELOPMENT",
        "Delivered a management platform with searchable registers,",
        "operational dashboards and Excel reporting.",
        "TECHNICAL INTERNSHIPS",
        "Example Labs | Mar-May 2026",
        "Analysed inspection records using Python and SQL.",
        "SELECTED DATA ANALYTICS & DASHBOARD PROJECTS",
        "Built a reporting pipeline using",
        "Python and SQL.",
        "CERTIFICATIONS & TECHNICAL LEARNING",
        "Python for Data Science",
    ):
        surface.textLine(line)
    canvas.drawText(surface)
    canvas.save()
    text, source = extract_document("synthetic.pdf", stream.getvalue())
    job = Job(
        title="Data Analyst",
        minimum_years=0,
        experience_weight=0,
        requirements=[
            Requirement(skill=s, importance="required", weight=1)
            for s in ["Excel", "SQL", "Python"]
        ],
    )
    report = analyze(text, job, AS_OF, source)
    assert report.match_score == 100
    assert report.resume.experience_months == 3
    assert report.algorithm_version == "rolelens-1.2"
    restored = load_report(dump_report(report).encode())
    assert restored.resume.extracted_text == text


def test_legacy_report_without_extracted_text_can_still_be_opened():
    import json

    from app.models import Job, Requirement
    from app.service import analyze
    from app.storage import load_report

    job = Job(
        title="Analyst",
        minimum_years=0,
        requirements=[Requirement(skill="SQL", importance="required", weight=1)],
    )
    report = analyze("Casey Blake\ncasey@example.com\nSKILLS\nSQL", job, AS_OF)
    data = report.model_dump(mode="json")
    del data["resume"]["extracted_text"]
    data["algorithm_version"] = "rolelens-1.1"
    assert load_report(json.dumps(data).encode()).resume.extracted_text == ""
