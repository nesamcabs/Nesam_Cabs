const edit = require('./edit.cjs');
edit('src/components/communication/Messages.tsx', [
['import InfoTip from "../ui/InfoTip";\n', 'import InfoTip from "../ui/InfoTip";\nimport NoticeDesignPicker from "./NoticeDesignPicker";\nimport { loadDesignFonts, noticeDesign, noticeDesignDataUrl, noticeDesignFile } from "../../domain/noticeDesigns";\n'],
['  const [file, setFile] = useState<File | null>(null);\n  const [preview, setPreview] = useState<string>(editing?.image?.url ?? "");\n',
`  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>(editing?.design ? "" : editing?.image?.url ?? "");
  // A chosen design wins over an uploaded picture; choosing one clears the other.
  const [design, setDesign] = useState(editing?.design ?? "");
  const [picking, setPicking] = useState(false);
  const [designUrl, setDesignUrl] = useState("");
  useEffect(() => {
    const chosenDesign = noticeDesign(design);
    if (!chosenDesign) return setDesignUrl("");
    let live = true;
    void loadDesignFonts(title).then(() => live && setDesignUrl(noticeDesignDataUrl(chosenDesign, title, 720)));
    return () => { live = false; };
  }, [design, title]);
`],
['    setFile(f);\n    setPreview(URL.createObjectURL(f));\n', '    setFile(f);\n    setDesign("");\n    setPreview(URL.createObjectURL(f));\n'],
['      const img = file ? await uploadGreeting(file) : image;\n',
`      // The design picture is drawn again only when the design or the title has changed.
      const sameDesign = design && editing?.design === design && editing.title === title.trim() && editing.image;
      const img = design
        ? sameDesign || (await uploadGreeting(await noticeDesignFile(design, title.trim())))
        : file ? await uploadGreeting(file) : image;
`],
['image: img ?? null, channels, push, recipients,', 'image: img ?? null, design, channels, push, recipients,'],
['    <Modal title={editing ? "Edit notification" : "Create notification"}', '    <>\n    <Modal title={editing ? "Edit notification" : "Create notification"}'],
['          <div className="cn-upload">\n',
`          <div className="cn-block nd-chosen">
            <span className="cn-label">Design</span>
            {designUrl && <img src={designUrl} alt={\`Design: \${noticeDesign(design)?.name}\`} />}
            <div>
              <Button size="sm" icon="eye" onClick={() => setPicking(true)}>{design ? "Change design" : "Choose from 50 designs"}</Button>
              {design && <Button size="sm" variant="ghost" icon="x" onClick={() => { setDesign(""); setImage(null); }}>No design</Button>}
            </div>
          </div>
          <div className="cn-upload">
`],
['<strong>Upload greeting image</strong>', '<strong>Or upload your own image</strong>'],
['<NoticePreview title={title} body={body} image={preview} footer=', '<NoticePreview title={title} body={body} image={design ? designUrl : preview} footer='],
['      </form>\n    </Modal>\n  );\n}\n\nfunction NoticePreview',
`      </form>
    </Modal>
    {picking && (
      <NoticeDesignPicker
        title={title} selected={design} onClose={() => setPicking(false)}
        onPick={(id) => { setDesign(id); setFile(null); setImage(null); setPreview(""); setPicking(false); }}
      />
    )}
    </>
  );
}

function NoticePreview`],
['alt="Greeting preview"', 'alt="Notification picture"'],
]);
edit('src/services/noticeService.ts', [
['  image: { name: string; url: string; path: string } | null;\n', '  image: { name: string; url: string; path: string } | null;\n  /** The ready design the picture was made from (domain/noticeDesigns); empty for an uploaded image or none. */\n  design?: string;\n'],
]);
edit('../functions/src/notify.ts', [
["    notification: { title: clip(n.title, 100), body: clip(n.message, 200) },\n",
"    // A notice with a picture (Communication designs) shows it in the phone's notification too.\n    notification: { title: clip(n.title, 100), body: clip(n.message, 200), ...(typeof n.meta?.imageUrl === 'string' && n.meta.imageUrl ? { imageUrl: n.meta.imageUrl } : {}) },\n"],
]);
