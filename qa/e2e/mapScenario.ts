import { openGraph, pick } from './graphScenarios.ts';
import { SEED_FOLLOW, HEX, uuid, PUT_ALL } from './fixtures.ts';
import { waitFor } from './harness.ts';
import type { Browser, Check } from './harness.ts';

export async function mapEditing(browser: Browser, check: Check) {
  const admin = await browser.open(browser.ext('options.html'));
  await admin.run(SEED_FOLLOW);
  const page = await openGraph(browser);
  await pick(page, 'Alpha');
  await page.run("document.getElementById('view-map').click()");
  const root = 'branch-' + uuid(HEX.A);
  check('맵 읽기 모드에서 선택한 페이지가 뿌리', await waitFor(page, `document.getElementById('${root}')?.textContent==='Alpha'`));
  const clickMapButton = (label: string) => page.run(`[...document.querySelectorAll('#map-view button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`);
  await clickMapButton('페이지 추가');
  await clickMapButton('Beta');
  const beta = 'branch-' + uuid(HEX.B);
  await page.run("document.getElementById('view-graph').click()");
  await page.run("document.getElementById('view-map').click()");
  check('다시 연 기본 맵에 두 페이지 표시', await waitFor(page, `!!document.getElementById('${root}') && !!document.getElementById('${beta}')`));
  await page.run(`document.getElementById('${beta}').click()`);
  await clickMapButton('맵에서 빼기');
  check('선택한 페이지만 맵에서 제거', await waitFor(page, `!!document.getElementById('${root}') && !document.getElementById('${beta}')`));
  await clickMapButton('새 맵 만들기');
  check('추가 맵 유료 안내', await waitFor(page, "document.getElementById('map-view').textContent.includes('추가 맵은 유료')"));
  const worker = await browser.worker();
  try {
    await worker.run(`globalThis.originalFetch=globalThis.fetch; globalThis.calls=[];globalThis.mockPages=new Map(); globalThis.fetch=async(url,init)=>{
      const body=JSON.parse(init.body); calls.push(body);
      if(url.endsWith('/search')) return Response.json({results:[...mockPages.values()],has_more:false});
      if(body.properties?.title.title[0].text.content==='권한 오류') return Response.json({code:'restricted_resource'},{status:403});
      await new Promise(r=>setTimeout(r,700));
      const id=init.method==='POST' && url.endsWith('/pages') ? crypto.randomUUID() : url.split('/')[5];
      const old=mockPages.get(id) ?? {};
      const result={...old,id,created_time:new Date().toISOString(),object:'page',url:'',last_edited_time:new Date().toISOString(),parent:body.parent ?? old.parent,
        in_trash:body.in_trash ?? false,properties:body.properties ? {title:{type:'title',title:[{plain_text:body.properties.title.title[0].text.content}]}} : old.properties};
      mockPages.set(id,result);
      if(body.properties?.title.title[0].text.content==='응답 유실') throw new TypeError('가짜 연결 끊김');
      return Response.json(result);
    }; true`);
    const denied = await page.run(
      "chrome.runtime.sendMessage({type:'map-edit',id:crypto.randomUUID(),edit:{kind:'rename',target:'none',title:'차단'}}).then(r=>!r.ok)",
    );
    check('편집을 켜기 전 워커 요청 0건', denied === true && (await worker.run('calls.length')) === 0);
    await admin.run("chrome.runtime.sendMessage({type:'map-writing',enabled:true})");
    if (!(await waitFor(page, "document.getElementById('map-view').innerText.includes('Tab 하위')"))) throw new Error('쓰기 모드 표시 없음');
    async function child(id: string, title: string) {
      await page.run(`document.getElementById(${JSON.stringify(id)}).focus()`);
      await page.press('Tab');
      if (!(await waitFor(page, 'document.querySelector(\'#map-view input[aria-label="가지 이름"]\') === document.activeElement')))
        throw new Error(
          '가지 이름 입력 초점 없음 ' +
            String(await page.run("[document.activeElement?.outerHTML.slice(0,180),document.getElementById('map-view').innerText].join(' / ')")),
        );
      await page.type(title);
      await page.press('Enter');
      return await waitFor(page, `[...document.querySelectorAll('[role=treeitem]')].some(b=>b.textContent===${JSON.stringify(title)})`);
    }
    check('맵에서 Tab과 Enter로 하위 페이지 생성', await child(root, '새 가지'));
    const parent = String(await page.run("[...document.querySelectorAll('[role=treeitem]')].find(b=>b.textContent==='새 가지').id"));
    check('생성 중인 가지의 자식 생성', await child(parent, '손자'));
    check(
      '저장 뒤 실제 ID를 받은 자식이 같은 트리에 남음',
      await waitFor(
        page,
        "[...document.querySelectorAll('[role=treeitem]')].some(b=>b.textContent==='손자' && !b.id.includes('local-') && b.getAttribute('aria-level')==='3')",
      ),
    );
    const grandchild = String(await page.run("[...document.querySelectorAll('[role=treeitem]')].find(b=>b.textContent==='손자').id"));
    async function key(key: string, modifiers = 0) {
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, modifiers });
    }
    const node = `document.getElementById(${JSON.stringify(grandchild)})`;
    await page.run(node + '.focus()');
    await key('F2');
    await page.type('다음');
    await page.press('Enter');
    check('F2 이름 변경', await waitFor(page, node + "?.textContent==='다음'"));
    await page.run(node + '.focus()');
    await key('ArrowLeft', 9);
    check('Alt Shift 왼쪽으로 한 단계 이동', await waitFor(page, node + "?.getAttribute('aria-level')==='2'"));
    await key('Delete');
    check('휴지통으로 보낸 가지 숨김', await waitFor(page, '!' + node));
    await key('z', 2);
    check('Ctrl Z로 휴지통에서 복원', await waitFor(page, node + "?.textContent==='다음'"));
    await key('z', 10);
    check('Ctrl Shift Z로 다시 휴지통', await waitFor(page, '!' + node));
    check('쓰기 줄을 모두 저장', await waitFor(page, "chrome.storage.local.get('editCount').then(s=>s.editCount===0)"));
    await child(root, '권한 오류');
    check('쓰기 거절 뒤 상태줄에서 취소 가능', await waitFor(page, "document.querySelector('#edit-status button:last-child')?.textContent==='취소'"));
    await page.run("document.querySelector('#edit-status button:last-child').click()");
    check(
      '취소하면 실패한 가지 사라짐',
      await waitFor(page, "![...document.querySelectorAll('[role=treeitem]')].some(b=>b.textContent.startsWith('권한 오류'))"),
    );
    await child(root, '응답 유실');
    await waitFor(page, "document.querySelector('#edit-status button')?.textContent==='다시 시도'");
    await page.run("document.querySelector('#edit-status button').click()");
    check(
      '생성 응답 유실 후 같은 페이지를 찾아 복구',
      await waitFor(page, "[...document.querySelectorAll('[role=treeitem]')].some(b=>b.textContent==='응답 유실' && !b.id.includes('local-'))"),
    );
    check(
      '응답 유실된 제목으로 생성 요청을 한 번만 보냄',
      (await worker.run("calls.filter(body=>body.properties?.title.title[0].text.content==='응답 유실').length")) === 1,
    );
    check('부모와 자식의 실제 버튼 영역이 겹치지 않음',await page.run(`document.querySelector('[aria-level="2"]').getBoundingClientRect().left >
      document.getElementById('${root}').getBoundingClientRect().right`)===true);
    await page.shot('map-editing');
    await page.run("document.getElementById('view-graph').click()");
    await pick(page, 'Alpha');
    await page.run("document.getElementById('add-child').click()");
    await page.type('그래프에서 만든 페이지');
    await page.press('Enter');
    check('그래프에서 만든 하위 페이지가 선택됨', await waitFor(page, "document.getElementById('sel-title').textContent==='그래프에서 만든 페이지'"));
    await waitFor(page, "chrome.storage.local.get('editCount').then(s=>s.editCount===0)");
    const perfRoot=crypto.randomUUID();
    await admin.run(`(async()=>{
      const root=${JSON.stringify(perfRoot)};
      const record=(id,title,parentPageId)=>({id,title,parentPageId,kind:'page',status:'ok',url:'',lastEdited:'',failCount:0});
      const pages=[record(root,'가지 배치 측정'),...Array.from({length:500},(_,i)=>record(crypto.randomUUID(),'가지 '+i,root))], links=[];
      ${PUT_ALL}
      await chrome.storage.local.set({editRevision:crypto.randomUUID()});
    })()`);
    await pick(page,'가지 배치 측정');
    await page.run("document.getElementById('view-map').click()");
    if (await page.run("!!document.querySelector('#map-view [role=treeitem]')")) await clickMapButton('페이지 추가');
    await page.run("document.querySelector('#map-view label input').focus()");
    await page.type('가지 배치 측정');
    await clickMapButton('가지 배치 측정');
    check('500개 가지를 트리로 표시',await waitFor(page,"document.querySelectorAll('#map-view [role=treeitem]').length>=501"));
    const elapsed=await page.run(`(async()=>{
      const frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const button=document.getElementById('branch-${perfRoot}').parentElement.querySelector('[aria-label="접기"]');
      button.click();await frame();
      const start=performance.now();button.click();await frame();return Math.round(performance.now()-start);
    })()`);
    check('500개 가지 다시 펼치기',await waitFor(page,"document.querySelectorAll('#map-view [role=treeitem]').length>=501"),elapsed+'ms');

  } finally {
    await worker.run('globalThis.fetch=globalThis.originalFetch;true');
    worker.close();
    await admin.run("chrome.runtime.sendMessage({type:'map-writing',enabled:false})");
  }
}
