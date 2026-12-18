// 入口。各部品を初期化してつなぐ
import './styles/main.css';
import { Controller } from './app/controller';
import { Store } from './app/store';
import { setupActionBar } from './ui/action-bar';
import { setupDropZone } from './ui/drop-zone';
import { setupFileList } from './ui/file-list';
import { setupSettingsPanel } from './ui/settings-panel';

/** このサイトのソースコード（GitHub）。リポジトリを作ったら設定する */
const SOURCE_URL = import.meta.env.VITE_SOURCE_URL as string | undefined;

const store = new Store();
const ctl = new Controller(store);

const renderSettings = setupSettingsPanel(ctl);
const renderActions = setupActionBar(ctl);
const renderList = setupFileList(ctl);
const render = () => {
  renderSettings();
  renderActions();
  renderList();
};
store.subscribe(render);
render();

setupDropZone(document.getElementById('drop-zone')!, document.getElementById('file-input') as HTMLInputElement, (inputs) => {
  void ctl.addFiles(inputs);
});

// 完了済みのファイルがある状態でページを離れようとしたら確認する（FR-46）
window.addEventListener('beforeunload', (e) => {
  if (ctl.hasResults()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ライセンスのダイアログ（NFR-11）
const dialog = document.getElementById('licenses') as HTMLDialogElement;
const sourceLink = document.getElementById('source-link') as HTMLAnchorElement;
if (SOURCE_URL) sourceLink.href = SOURCE_URL;
else document.getElementById('source-line')!.hidden = true;
document.getElementById('open-licenses')!.addEventListener('click', () => dialog.showModal());
document.getElementById('close-licenses')!.addEventListener('click', () => dialog.close());
