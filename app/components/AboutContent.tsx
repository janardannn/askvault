/** Shared About content — rendered both in the /about route and the in-app overlay. */
export function AboutContent() {
  return (
    <div className="about-main">
      <header className="about-hero">
        <h1>About askvault</h1>
        <p className="about-tagline">Talk to your second brain.</p>
      </header>

      <section className="about-section">
        <h2>Why</h2>
        <p>
          I (
          <a href="https://github.com/janardannn" target="_blank" rel="noopener noreferrer">
            @janardannn
          </a>
          ) basically live in Obsidian. Work notes, half-baked ideas, things I
          figured out at 2 AM and didn&apos;t want to lose — it all goes in there.
        </p>
        <p>
          The trouble is finding it again. I always <em>remember</em> that I wrote
          something down — some fix, some doc, some idea — I just can&apos;t remember
          where. It&apos;s worst at work: when I&apos;m deep in something I drop a
          pile of notes as I go, and a week later I need the exact file back. I
          don&apos;t want to click through folders trying to recall what I named it.
          I want to ask, in plain words, &ldquo;where did I write about X?&rdquo; and
          get the right notes.
        </p>
        <p>
          That&apos;s all askvault is. You talk to your vault, it finds the notes —
          and it can only ever read them, so there&apos;s no chance of it touching
          anything.
        </p>
      </section>

      <section className="about-section">
        <h2>How it works</h2>
        <p>
          I didn&apos;t want my notes on someone&apos;s server, so they never go to one.
          The files stay on your computer and are read there. What has to be kept, such
          as your chats, goes into a database that belongs to you.
        </p>
        <ul className="about-points">
          <li>
            <strong>Your vault, read-only.</strong> You pick a folder with the
            browser&apos;s file picker. askvault asks for read access only and has no
            way to write, rename, or delete anything in it. No file of it is ever
            uploaded, and the folders you leave out are never read at all.
          </li>
          <li>
            <strong>Search runs on your computer.</strong> askvault builds its own
            index of your notes in the browser&apos;s memory, and it is gone when you
            close the tab. Searching by words sends nothing.
          </li>
          <li>
            <strong>You decide what is sent.</strong> To answer, the parts of your
            notes the model needs go through the askvault server to OpenRouter, which
            picks the company that runs the model you chose. The server adds your key
            and passes them on. It keeps none of it. A thorough analysis sends the notes
            you picked in full, after showing you the list and the price. What you link
            or add to a question goes along with it, and so does what fits it in your
            memory, if you have one. You see how much that is before you send it. Search by meaning is off until you
            agree to send every note once, and the entries of your memory each time you open
            askvault. A second model that puts matches in order is off until you agree as
            well.
          </li>
          <li>
            <strong>The web is off until you turn it on.</strong> With Web on, the
            assistant can search for what isn&apos;t in your notes. The words of each
            search can come from your notes, and go through OpenRouter to Exa, a search
            company. You see every search in the chat, and the pages it found.
          </li>
        </ul>
      </section>

      <section className="about-section">
        <h2>What is saved, and who can read it</h2>
        <ul className="about-points">
          <li>
            <strong>In your own database:</strong> chats, reports, prompts, settings, and
            the numbers search by meaning works with. Saved chats hold your questions and
            the answers, but not the text that was read in your notes, only where it was.
            Answers can quote your notes, of course. All of it is encrypted first, so
            whoever runs your database sees only how much there is and from when.
          </li>
          <li>
            <strong>Locked with your passphrase:</strong> your chats and reports, your
            memory and, if you want, a copy of your notes cut into chunks, so that you can
            ask about them in a browser that doesn&apos;t have the folder. All of this is
            locked in your browser before it is sent. Neither the server nor your database
            can open it, and nobody can recover it if you forget the passphrase. What a
            question needs of it passes through the server on its way to the model. The
            server doesn&apos;t keep that.
          </li>
          <li>
            <strong>Encrypted by the askvault server:</strong> settings, prompts, the names
            of your vaults and the numbers for search by meaning. The server has the key to
            these.
          </li>
          <li>
            <strong>With askvault:</strong> your name and email address from Google, your
            OpenRouter key and the address of your database, both encrypted, and on which
            days you were here. Settings, Account deletes all of it.
          </li>
          <li>
            <strong>Counted:</strong> how many people visit, from which country and with
            which browser, through Vercel Analytics, without cookies. Never what you ask,
            and nothing about your notes.
          </li>
        </ul>
      </section>

      <section className="about-section">
        <h2>It gets to know you, if you want</h2>
        <ul className="about-points">
          <li>
            <strong>A memory you can look at.</strong> askvault learns
            from your chats what matters to you, and keeps it as a graph of themes with
            what belongs to them. You can correct and forget anything in it, see
            what it learned when, and keep it out of a single chat. While you chat, a small
            model, or the one you choose for it, reads your question, the answer and the notes
            that were opened for it to learn from them. The rest of your vault isn’t read for that.
          </li>
          <li>
            <strong>One key to all of it.</strong> askvault only opens with your passphrase,
            or with a fingerprint where the browser can do it. You choose for how many
            minutes, hours or days this browser remembers it, and one click on the lock at
            the top shuts it.
          </li>
          <li>
            <strong>Hidden chats.</strong> A folder at the end of the list keeps chats out
            of sight: they are in no list, search or menu until you show again that
            it&apos;s you, and the memory learns nothing from them.
          </li>
          <li>
            <strong>Set up new chats once.</strong> Settings, New chats has what every new
            chat starts with: web search, memory, the layout of answers, the model and more.
            You can still change each of them in a single chat.
          </li>
          <li>
            <strong>It says when a closer look would help.</strong> When a question needs
            more than a search can show, the assistant suggests reading all the notes about
            it, with the list and the cost. When a question can mean two things, it asks
            back once.
          </li>
          <li>
            <strong>Chats get a proper name.</strong> A small model reads the first question
            and the start of its answer. You can type your own name, or turn this off under
            Settings, Assistant.
          </li>
        </ul>
      </section>

      <section className="about-section">
        <h2>Say exactly what you mean</h2>
        <ul className="about-points">
          <li>
            <strong>Link it.</strong> Type <code>[[</code> for a note, or for one
            heading or block of it, and its text goes with your question.{" "}
            <code>@</code> is for folders, dates, earlier chats and reports, and{" "}
            <code>#</code> for tags. You can also select text in an open note and ask
            about just that, bring in the notes a note links to, or have the answer use
            only what you linked.
          </li>
          <li>
            <strong>Add pictures and files.</strong> Take them from your vault, or drop
            them in from your computer.
          </li>
          <li>
            <strong>See the cost before you send.</strong> As soon as you type, askvault
            shows roughly what sending the question costs, with the chat so far and
            everything you linked. Click it to see every piece. If you would rather not see
            prices, Settings, Models has a switch that hides them in all chats.
          </li>
          <li>
            <strong>Keep the questions you ask often.</strong> Type <code>/</code> at the
            start of the box for saved prompts. Some are built in, you can write your
            own, and every note in a folder you choose can be one. Blanks like{" "}
            <code>{"{{today}}"}</code> are filled in for you, and Tab takes you through
            the rest.
          </li>
          <li>
            <strong>Choose how it answers.</strong> Pick short, a table, a timeline, a
            checklist or detailed for one question. If a question came out wrong, change
            it and send it again. The new answer replaces what came after it.
          </li>
          <li>
            <strong>Use another model for one chat.</strong> Settings, Models has the
            model for all your chats. The switcher at the top only changes the chat in
            front of you.
          </li>
          <li>
            <strong>Choose how long a model thinks.</strong> For models with levels, the
            button next to the model sets the effort for the chat in front of you, and
            Settings, Models has the one for all chats. More effort helps with hard
            questions, takes longer and usually costs more.
          </li>
        </ul>
      </section>

      <section className="about-section">
        <h2>Answers you can check</h2>
        <ul className="about-points">
          <li>
            <strong>Every note is one click away.</strong> Where an answer names a note,
            there is a small marker. Hold the mouse over it for the full path, and click it
            to open the note at that line.
          </li>
          <li>
            <strong>Quotes are checked.</strong> When an answer is finished, your
            browser compares its quotes with the notes the chat has read. If one
            isn&apos;t there, a warning under the answer shows it. The answer itself
            stays as it was. Only clear cases are reported, so no warning
            doesn&apos;t prove that every quote is right.
          </li>
          <li>
            <strong>Text that was already sent can cost less.</strong> Each step of
            an answer sends the chat so far again. askvault keeps its start the same,
            because many providers charge less for text they still hold. Claude and
            Qwen models are asked to hold it for five minutes, which you can change
            under Settings, Advanced. With a paid model, the
            line under an answer says how much was reused.
          </li>
          <li>
            <strong>A second model can put the best matches first.</strong> This is
            off until you agree to it. For every search the assistant makes, it gets
            the question and up to 40 short parts of your notes. Only the companies
            named when you agree receive them.
          </li>
        </ul>
        <p>
          How well search finds the right note is measured too. In the source code,{" "}
          <code>npm run eval</code> tries it on made-up notes.
        </p>
      </section>

      <section className="about-section">
        <h2>Tech</h2>
        <div className="about-grid">
          <div><span className="ag-k">Frontend</span><span className="ag-v">Next.js 15, React 19, TypeScript</span></div>
          <div><span className="ag-k">AI</span><span className="ag-v">Vercel AI SDK v6, OpenRouter (BYOK)</span></div>
          <div><span className="ag-k">Vault</span><span className="ag-v">File System Access API (read-only)</span></div>
          <div><span className="ag-k">Search</span><span className="ag-v">SQLite in a web worker, only in memory</span></div>
          <div><span className="ag-k">Storage</span><span className="ag-v">Your own Postgres or MySQL, through Prisma</span></div>
          <div><span className="ag-k">Encryption</span><span className="ag-v">AES-256-GCM in the browser for what your passphrase locks, and on the server for everything</span></div>
          <div><span className="ag-k">UI</span><span className="ag-v">Hand-rolled CSS, canvas constellation</span></div>
          <div><span className="ag-k">Hosting</span><span className="ag-v">Vercel</span></div>
        </div>
      </section>

      <section className="about-section">
        <h2>Open source</h2>
        <p>
          It&apos;s open source — poke around the read-only vault layer, the
          encryption, and the agent on{" "}
          <a href="https://github.com/janardannn" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          .
        </p>
      </section>
    </div>
  );
}
