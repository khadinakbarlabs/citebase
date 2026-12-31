"""Offline Playwright regression covering setup choices, save errors and research navigation."""
from pathlib import Path
import re
from playwright.sync_api import sync_playwright, expect
from walk_browser import open_browser

ROOT = Path(__file__).resolve().parents[2]
with sync_playwright() as runner, open_browser(runner) as browser:
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.set_content('<main></main>')
    page.add_script_tag(path=str(ROOT / 'site/app/core.js'))
    page.add_script_tag(path=str(ROOT / 'site/app/charts.js'))
    page.add_script_tag(path=str(ROOT / 'site/app/days.js'))
    page.add_script_tag(path=str(ROOT / 'site/app/icons.js'))
    for name in ('nav-map', 'usage', 'loading', 'feedback', 'retry', 'redraw', 'add-box', 'questions-editor', 'business-model', 'business-card', 'ai-reading', 'brand-details', 'about-website'):
        page.add_script_tag(path=str(ROOT / f'site/app/{name}.js'))
    page.add_script_tag(path=str(ROOT / 'site/app/onboarding.js'))
    page.evaluate("""() => {
      const state={stage:'competitors',revision:1,competitors:[],terms:[{term:'buyer search',selected:true}]};
      CB.demo=false; window.calls=[];
      CB.work=async (slug,op,data)=>{
        if(op==='onboarding_get')return state;
        if(op==='onboarding_save'){calls.push(data);if(data.competitors?.[0]==='invalid')throw Error('Invalid competitor');state.stage=data.step==='competitors'?'terms':'research';state.revision++;return state;}
        if(op==='research_get')return {keywords:[{term:'buyer search',clicks:8}],ai:[{engine:'Claude',term:'Question',answers:null,mentions:1,position:3,position_samples:1,position_evidence:['3. Fixture Brand']}],first_party:{ga4:{source:'Google Analytics',provenance:'google_sync',rows:Array.from({length:5000},(_,i)=>({source:'channel-'+i,sessions:i}))},gsc:{source:'Google Search Console',provenance:'google_sync',rows:[{term:'Observed query',clicks:4,impressions:90}]}}};
        return {};
      };
      CB.onboarding(document.querySelector('main'),{brand:{site:'https://example.org'}},'sample');
    }""")
    competitor = page.get_by_label('Additional competitors')
    competitor.fill('invalid')
    page.get_by_role('button', name='Save and continue').click()
    expect(page.get_by_role('status').filter(has_text='Invalid competitor')).to_be_visible()
    competitor.fill('example.net')
    page.get_by_role('button', name='Save and continue').click()
    expect(page.get_by_label('buyer search')).to_be_checked()
    page.get_by_role('button', name='Use recommended terms').click()
    expect(page.get_by_role('heading', name='AI rank by AI tool')).to_be_visible()
    expect(page.get_by_text('buyer search', exact=True)).to_be_visible()
    expect(page.get_by_text('total answers unknown',exact=False)).to_be_visible()
    page.get_by_text('View ranking evidence').click()
    expect(page.get_by_text('3. Fixture Brand')).to_be_visible()
    expect(page.get_by_text('Showing 10 of 5000 matching rows')).to_be_visible()
    page.get_by_role('searchbox',name='Filter traffic sources').fill('channel-4999')
    expect(page.locator('.gr-table').get_by_text('channel-4999',exact=True)).to_be_visible()
    expect(page.get_by_text('Observed query',exact=True)).to_be_visible()
    assert page.evaluate('calls.at(-1).use_recommended && calls.at(-1).revision===2')

    # The answers per AI tool and the cited pages come in parts. An engine from before that sends both lists whole.
    show = """({engine, fail}) => {
      const rows=n=>Array.from({length:n},(_,i)=>({engine:i%2?'Claude':'ChatGPT',term:'Question '+i,brand:'Bakery',answers:1,mentions:1,snapshot:'week',observed_at:'2026-12-01'}));
      const all={ai:rows(230),citations:rows(3).map((r,i)=>({...r,url:'https://news.example/'+i}))}, total=230;
      window.asked=[]; window.grown=0; window.down=fail;
      CB.work=async (slug,op,data)=>{
        if(op==='onboarding_get')return {stage:'research',revision:1,competitors:[],terms:[]};
        if(op!=='research_get')return {};
        asked.push(data);
        if(engine==='old'){
          if(data.lists)throw Error('Use only the supported fields for this project operation.');
          return {...all,keywords:[]};
        }
        if(down){down=false;throw Error('Could not reach Citebase.');}
        const start=data.offset||0, wants=data.lists||[], size=total+grown;
        const about=k=>({total:k==='ai'?size:3,next:!wants.includes(k)?0:k==='ai'&&start+100<size?start+100:null});
        return {keywords:[],ai:wants.includes('ai')?all.ai.slice(start,start+100).map(r=>({...r,cited_pages:7})):[],citations:wants.includes('citations')?all.citations:[],
          long_lists:{ai:{...about('ai'),tools:['ChatGPT','Claude']},citations:about('citations'),how:'x'}};
      };
      document.body.innerHTML='<main></main>';
      CB.onboarding(document.querySelector('main'),{brand:{site:'https://example.org'}},'sample');
    }"""
    ai = page.locator("section.setup-card").filter(has=page.get_by_role("heading", name="AI rank by AI tool", exact=True))
    page.evaluate(show, {"engine": "new", "fail": False})
    expect(ai.get_by_text("No saved answers from Gemini.")).to_be_visible()
    expect(page.locator(".setup-metrics")).to_contain_text("230")
    expect(ai.locator(".setup-record").first).to_contain_text("Cited pages7")
    ai.get_by_text("Show 224 more records").click()
    expect(ai.get_by_text("Showing the newest 100 of 230.")).to_be_visible()
    more = ai.get_by_role("button", name="Show more")
    more.click()
    expect(ai.locator(".setup-record")).to_have_count(200)
    page.evaluate("down=true")
    more.click()  # a lost answer keeps what is there and can be asked again
    expect(ai.get_by_text("Could not reach Citebase.")).to_be_visible()
    more.click()
    expect(ai.get_by_text("All 230 are shown.")).to_be_visible()
    expect(ai.locator(".setup-record")).to_have_count(230)
    expect(more).to_have_count(0)
    assert page.evaluate("asked.map(d=>d.offset||0)") == [0, 100, 200, 200]
    # A new AI check came in between two parts: the list starts again from the newest, without doubles.
    page.evaluate(show, {"engine": "new", "fail": False})
    ai.get_by_text("Show 224 more records").click()
    page.evaluate("grown=5")
    more.click()
    expect(ai.get_by_text("Show 229 more records")).to_be_visible()
    expect(ai.locator(".setup-record")).to_have_count(100)
    # The first answer was lost: never an empty list that looks like "no answers".
    page.evaluate(show, {"engine": "new", "fail": True})
    expect(page.get_by_text("Could not load the saved research")).to_be_visible()
    expect(ai).to_have_count(0)
    page.get_by_role("button", name="Try again").click()
    expect(ai.locator(".setup-record")).to_have_count(100)
    page.evaluate(show, {"engine": "old", "fail": False})
    expect(ai.locator(".setup-record")).to_have_count(230)
    expect(ai.get_by_role("button", name="Show more")).to_have_count(0)
    assert page.evaluate("asked.length") == 2
    browser.close()

# Exercise the production router, creation dialog and connector with in-memory account storage.
import project_work_journey as dashboard
from setup_journey import audit_website, section

class JourneyComplete(Exception):
    pass

def full_dashboard(page, base, call, ops):
    page.set_viewport_size({"width":390, "height":844})
    page.goto(base + "/app/#/")
    page.get_by_role("button",name="Add a project",exact=True).click()
    dialog = audit_website(page, "copper.example")
    # Saved without questions: they are picked later, in Project setup.
    for box in section(dialog, "Buying questions").get_by_role("checkbox").all():
        box.uncheck()
    dialog.get_by_role("button",name="Save only").click()
    # A new project lands on Home: the first open step of setup is the one next step. The "Finish setup" card names it and
    # counts the steps, and the same step is the first job under "Suggested next". Both open the same page.
    expect(page).to_have_url(base + "/app/#/p/copper-example/home")
    setup, step = page.locator(".home-queue"), page.get_by_role("region", name="Suggested next").get_by_role("listitem").first
    expect(setup.get_by_role("heading", level=2)).to_have_text("Finish setup")
    expect(setup.get_by_role("progressbar", name="Setup progress")).to_have_attribute("title", re.compile(r"^\d of \d done$"))
    expect(setup).to_contain_text("Next: Pick the questions buyers ask AI")
    expect(setup.get_by_role("link", name="Continue")).to_have_attribute("href", "#/p/copper-example/settings")
    expect(step).to_contain_text("Pick the questions buyers ask AI")
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    step.get_by_role("link", name="Pick questions").click()
    expect(page).to_have_url(base + "/app/#/p/copper-example/settings")
    expect(page.get_by_label("Atlas", exact=False).first).to_be_visible()
    call("project_work",{"project":"copper-example","operation":"research_import","data":{"expected_revision":0,"observed_at":"2025-01-01","source":"Fixture Google results","pages":[{"domain":"searchfixture.com","url":"https://searchfixture.com/guide","term":"Copper marketing software","position":2,"estimated_traffic":None}]}})
    page.evaluate("""() => {
      const original=CB.researchCollection.panel;
      CB.researchCollection.panel=(slug,plan,notify,opts)=>{
        const result=original(slug,plan,notify,opts);
        if(opts?.discovery)result.append(CB.h('button',{text:'Finish fixture import',onclick:()=>{notify({});notify({});}}));
        return result;
      };
    }""")
    page.get_by_text("Optional competitor search check",exact=True).click()
    page.get_by_role("button",name="Finish fixture import").click()
    expect(page.get_by_role("checkbox",name="searchfixture.com",exact=False)).not_to_be_checked()
    expect(page.get_by_text("Review the Google search competitors",exact=False)).to_be_visible()
    page.get_by_label("Website domain for Atlas",exact=True).fill("atlasfixture.com")
    page.get_by_label("Additional competitors").fill("Example Rival")
    page.get_by_role("button",name="Save and continue").click()
    page.get_by_label("Additional search terms").fill("Copper marketing software")
    page.get_by_role("button",name="Save and continue").click()
    expect(page.get_by_role("heading",name="AI rank by AI tool")).to_be_visible()
    page.goto(base + "/app/#/p/copper-example/home")
    # Rivals, questions and the site check are done, so the next step is the AI check: a button that opens its window,
    # never a run by itself.
    expect(setup).to_contain_text("Next: Run your first AI check")
    expect(setup.get_by_role("button", name="Continue")).to_be_visible()
    expect(step).to_contain_text("Run your first AI check")
    step.get_by_role("button", name="Run AI check").click()
    quote = page.get_by_role("dialog").last
    expect(quote).to_be_visible()
    expect(quote).not_to_contain_text("AI check running")
    page.keyboard.press("Escape")
    page.goto(base + "/app/#/p/copper-example/settings")
    expect(page.get_by_role("heading",name="Questions, plan and research")).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.get_by_role("button", name="Search terms",exact=True).click()
    page.get_by_role("button", name="Use recommended terms").click()
    expect(page.get_by_role("heading",name="Questions, plan and research")).to_be_visible()
    assert sum(req.get("arguments",{}).get("operation")=="onboarding_suggest" for req in ops)==2
    setup = call("project_work", {"project":"copper-example","operation":"onboarding_get","data":{}})["result"]
    assert any(row.get("domain")=="atlasfixture.com" for row in setup["competitors"])
    question = setup["questions"][0]
    call("save_results", {"project":"copper-example",
                          "runs":[{"snapshot":"baseline","prompt_id":question["prompt_id"],"platform":"chatgpt","cited_urls":["https://publisher.example/copper"]}]})
    page.reload()
    page.get_by_role("button", name="Review author and outreach").click()
    expect(page.get_by_role("dialog").get_by_role("heading",name="Contact the cited publisher")).to_be_visible()
    expect(page.get_by_role("dialog").get_by_text(question["prompt"],exact=True)).to_be_visible()
    page.get_by_role("dialog").get_by_role("button", name="Close").click()
    # Exactly one AI check is saved now: Home shows the first result once, from the saved numbers, with no practice label.
    home = base + "/app/#/p/copper-example/home"
    page.goto(home)
    result = page.locator(".fr")
    expect(result).to_contain_text("Your first result")
    expect(result).not_to_contain_text("Practice")
    expect(result.get_by_role("heading", level=2)).to_contain_text("AI tools")
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    # It stays through a reload until it is dismissed or the visitor leaves Home; then it never comes back.
    page.reload()
    expect(result).to_be_visible()
    result.get_by_role("button", name="Go to my dashboard").click()
    expect(result).to_have_count(0)
    page.reload()
    expect(page.locator(".home-queue")).to_have_attribute("aria-busy", "false")
    expect(result).to_have_count(0)
    page.evaluate("() => window.CitebasePrefs.reset()")
    page.reload()
    expect(result).to_be_visible()
    page.goto(base + "/app/#/p/copper-example/answers")
    expect(page).to_have_url(base + "/app/#/p/copper-example/answers")
    page.goto(home)
    expect(page.locator(".home-queue")).to_have_attribute("aria-busy", "false")
    expect(result).to_have_count(0)
    call("save_results",{"project":"legacy-brand","brand":{"name":"Legacy brand","aliases":["Previous name"]}})
    page.goto(base + "/app/#/p/legacy-brand/setup")
    page.get_by_label("Project website").fill("legacybrandfixture.com")
    page.get_by_role("button",name="Save website and continue").click()
    expect(page.get_by_label("Additional competitors")).to_be_visible()
    legacy=call("get_history",{"project":"legacy-brand"})["brand"]
    assert legacy["site"]=="https://legacybrandfixture.com/" and "Previous name" in legacy["aliases"]
    page.goto(base + "/app/?demo=1#/p/acme-payroll/setup")
    expect(page.get_by_text('Sample: sign in to save.', exact=False)).to_be_visible()
    page.get_by_role('button',name='View search terms').click()
    page.get_by_role('button',name='View research').click()
    expect(page.get_by_text('Fictional sample research.',exact=False)).to_be_visible()
    expect(page.get_by_text('Fictional Search Console export',exact=True).first).to_be_visible()
    for defaults in [True, False]:
        page.get_by_role('switch',name='Try changes in practice').check()
        page.get_by_role('checkbox').first.uncheck()
        page.get_by_role('button',name='Save and continue').click()
        if not defaults:page.get_by_label('Additional search terms').fill('Practice term')
        page.get_by_role('button',name='Use recommended terms' if defaults else 'Save and continue').click()
        expect(page.get_by_role('heading',name='Questions, plan and research')).to_be_visible()
        page.get_by_role('button',name='Reset practice').click()
        expect(page.get_by_role('checkbox').first).to_be_disabled()
    raise JourneyComplete

if __name__ == '__main__':
    import work_onboarding
    work_onboarding.site_pages = lambda site: [{"url":site.rstrip("/")+"/compare/Atlas","title":"Copper buying guide","h1":["Copper marketing software"]}]
    dashboard.check_portfolio = full_dashboard
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS website creation, selected competitor and term, research and return to setup at 390px")
