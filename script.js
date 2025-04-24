// Ensure websim is available
if (!window.websim) {
    alert("Websim environment not detected. This application requires the websim platform.");
    // Disable UI elements if websim is not found
    document.getElementById('generate-character-btn').disabled = true;
    document.getElementById('start-comic-btn').disabled = true;
    document.getElementById('next-panel-btn').disabled = true;
}

const generateCharacterBtn = document.getElementById('generate-character-btn');
const characterPromptInput = document.getElementById('character-prompt');
const charactersListDiv = document.getElementById('characters-list');
const characterSelectionDiv = document.getElementById('character-selection');
const storyPromptTextarea = document.getElementById('story-prompt');
const startComicBtn = document.getElementById('start-comic-btn');
const comicPanelsDiv = document.getElementById('comic-panels');
const nextPanelBtn = document.getElementById('next-panel-btn');
const loadingIndicator = document.getElementById('loading-indicator');

let characters = []; // Stores { id, name, description, visualDetails, seed, imageUrl }
let comicHistory = []; // Stores { panel_text, image_prompt_details, imageUrl }
let currentStoryPrompt = "";
let selectedCharacterIds = [];
let characterIdCounter = 0;
let storyConversationHistory = []; // For maintaining context with the LLM

// --- Loading Indicator ---
function showLoading(message = "Generating...") {
    loadingIndicator.querySelector('p').textContent = message;
    loadingIndicator.style.display = 'flex';
}

function hideLoading() {
    loadingIndicator.style.display = 'none';
}

// --- Character Generation ---
generateCharacterBtn.addEventListener('click', generateCharacter);

async function generateCharacter() {
    showLoading("Generating character...");
    const userPrompt = characterPromptInput.value.trim();
    const characterSeed = Math.floor(Math.random() * 1000000); // Seed for image consistency

    try {
        // 1. Generate Character Description using LLM
        const descriptionPrompt = `Generate a concise description for a comic book character. ${userPrompt ? `Base it on the idea: "${userPrompt}".` : 'Invent a unique character.'} Include a name and key visual details suitable for image generation. Respond directly with JSON, following this JSON schema, and no other text: {"name": string; "description": string; "visual_details": string;}`;
        
        let completion = await websim.chat.completions.create({
            messages: [{ role: "user", content: descriptionPrompt }],
            json: true,
        });

        let characterData = JSON.parse(completion.content);
        characterData.seed = characterSeed;
        characterData.id = characterIdCounter++;

        // 2. Generate Character Image using Seed and Description
        const imageGenPrompt = `Comic book style character portrait: ${characterData.name}, ${characterData.description}. ${characterData.visual_details}.`;
       
        const imageResult = await websim.imageGen({
            prompt: imageGenPrompt,
            seed: characterData.seed,
            aspect_ratio: "1:1"
        });
        characterData.imageUrl = imageResult.url;

         // 3. (Optional but recommended) Analyze image for better consistency later (Simplified for now)
         // In a more advanced version, you'd call the LLM again with the imageURL
         // to get more structured visual details. For now, we'll rely on the initial description + seed.
         // characterData.analyzedVisuals = await analyzeImage(imageResult.url);

        characters.push(characterData);
        displayCharacters();
        updateCharacterSelection();
        characterPromptInput.value = ""; // Clear input

    } catch (error) {
        console.error("Error generating character:", error);
        alert(`Failed to generate character. ${error.message || error}`);
    } finally {
        hideLoading();
    }
}

function displayCharacters() {
    charactersListDiv.innerHTML = ''; // Clear existing characters
    characters.forEach(char => {
        const card = document.createElement('div');
        card.classList.add('character-card');
        card.innerHTML = `
            <img src="${char.imageUrl}" alt="${char.name}">
            <p>${char.name}</p>
        `;
        charactersListDiv.appendChild(card);
    });
     startComicBtn.disabled = characters.length === 0 || storyPromptTextarea.value.trim() === '';
}

function updateCharacterSelection() {
    characterSelectionDiv.innerHTML = ''; // Clear existing options
     characters.forEach(char => {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = char.id;
        checkbox.id = `char-select-${char.id}`;
        checkbox.addEventListener('change', handleCharacterSelectionChange);
        
        label.htmlFor = `char-select-${char.id}`;
        label.appendChild(checkbox);
        label.appendChild(document.createTextNode(` ${char.name}`));
        characterSelectionDiv.appendChild(label);
     });
}

function handleCharacterSelectionChange() {
    selectedCharacterIds = Array.from(characterSelectionDiv.querySelectorAll('input[type="checkbox"]:checked'))
                               .map(cb => parseInt(cb.value));
    // Enable start button only if prompt and at least one character is selected
    startComicBtn.disabled = characters.length === 0 || storyPromptTextarea.value.trim() === '' || selectedCharacterIds.length === 0;
}

storyPromptTextarea.addEventListener('input', () => {
     startComicBtn.disabled = characters.length === 0 || storyPromptTextarea.value.trim() === '' || selectedCharacterIds.length === 0;
});


// --- Comic Generation ---
startComicBtn.addEventListener('click', startComic);
nextPanelBtn.addEventListener('click', () => generatePanel()); // Pass no args to continue story

async function startComic() {
    currentStoryPrompt = storyPromptTextarea.value.trim();
    if (!currentStoryPrompt || selectedCharacterIds.length === 0) {
        alert("Please provide a story prompt and select at least one character.");
        return;
    }

    showLoading("Starting comic...");

    comicHistory = [];
    comicPanelsDiv.innerHTML = ''; // Clear previous comic
    nextPanelBtn.style.display = 'none'; // Hide button initially

    // Prepare initial context for the story LLM
     const selectedChars = characters.filter(c => selectedCharacterIds.includes(c.id));
     const characterDescriptions = selectedChars.map(c => `${c.name}: ${c.description}. Key visuals: ${c.visual_details}`).join('\n');

    storyConversationHistory = [
        {
            role: "system",
            content: `You are a comic book writer. Create a sequence of comic panels based on a user prompt and character descriptions. For each step, provide the narration or dialogue for the *current* panel and a brief visual description for the image generation prompt for that *same* panel. Keep the story progressing logically. Respond ONLY with JSON in the format: {"panel_text": string; "image_prompt_details": string;} and no other text.`
        },
        {
            role: "user",
            content: `Start a comic story based on this prompt: "${currentStoryPrompt}"\n\nCharacters involved:\n${characterDescriptions}\n\nGenerate the first panel.`
        }
    ];

    await generatePanel(true); // Generate the first panel
    hideLoading(); // Hide loading after first panel is done
}

async function generatePanel(isFirstPanel = false) {
    showLoading(`Generating panel ${comicHistory.length + 1}...`);
    nextPanelBtn.disabled = true; // Disable button while generating

    try {
        const selectedChars = characters.filter(c => selectedCharacterIds.includes(c.id));
        
        // If not the first panel, add a user message to continue
        if (!isFirstPanel) {
            storyConversationHistory.push({ role: "user", content: "Generate the next panel." });
        }

        // Ensure history doesn't get too long (optional, adjust limit as needed)
        if (storyConversationHistory.length > 10) {
            storyConversationHistory = [storyConversationHistory[0], ...storyConversationHistory.slice(-9)]; // Keep system prompt + last 9 messages
        }

        // 1. Get panel text and image details from LLM
        let panelContentCompletion = await websim.chat.completions.create({
            messages: storyConversationHistory,
            json: true,
        });

        let panelContent = JSON.parse(panelContentCompletion.content);

        // Add LLM response to history
        storyConversationHistory.push({ role: "assistant", content: panelContentCompletion.content });

        // 2. Construct image generation prompt
        // Prioritize characters involved in this specific panel if possible, otherwise use all selected.
        // For simplicity, we use all selected characters' details here.
        // A more advanced approach would involve the LLM identifying characters in the panel_text.
        const characterInfoForImage = selectedChars.map(c => `${c.name} (${c.visual_details})`).join(', ');
        const imageGenPrompt = `Comic book panel style. Scene: ${panelContent.image_prompt_details}. Featuring: ${characterInfoForImage}. Style: vibrant, dynamic comic art.`;

        // Use a seed combination - maybe story seed + panel number? Or just a character seed if one is central?
        // Using the first selected character's seed for some consistency. Could be improved.
        const panelSeed = selectedChars.length > 0 ? selectedChars[0].seed + comicHistory.length : Math.floor(Math.random() * 100000);

        // 3. Generate Panel Image
        const imageResult = await websim.imageGen({
            prompt: imageGenPrompt,
            seed: panelSeed, // Use a consistent-ish seed
             aspect_ratio: "16:9" // Or "4:3" for a more square panel
        });
        const panelImageUrl = imageResult.url;

        // 4. Store panel history
        comicHistory.push({
            panel_text: panelContent.panel_text,
            image_prompt_details: panelContent.image_prompt_details,
            imageUrl: panelImageUrl
        });

        // 5. Create and display the panel element
        createPanelElement(panelImageUrl, panelContent.panel_text);

        // 6. Show and enable the "Next Panel" button
        nextPanelBtn.style.display = 'block';
        nextPanelBtn.disabled = false;

    } catch (error) {
        console.error("Error generating panel:", error);
        alert(`Failed to generate panel ${comicHistory.length + 1}. ${error.message || error}`);
        // Still enable button so user can retry if it was a temporary issue
        nextPanelBtn.disabled = false;
        if (comicHistory.length > 0) { // Only show button if at least one panel exists
             nextPanelBtn.style.display = 'block';
        }
    } finally {
        hideLoading();
    }
}

function createPanelElement(imageUrl, text) {
    const panelDiv = document.createElement('div');
    panelDiv.classList.add('panel');

    const img = document.createElement('img');
    img.src = imageUrl;
    img.alt = `Comic panel ${comicHistory.length}`;

    const textDiv = document.createElement('div');
    textDiv.classList.add('panel-text');
    textDiv.textContent = text; // Using textContent for safety

    panelDiv.appendChild(img);
    panelDiv.appendChild(textDiv);
    comicPanelsDiv.appendChild(panelDiv);

    // Scroll to the new panel
    panelDiv.scrollIntoView({ behavior: 'smooth', block: 'end' });
}

// Initial setup
displayCharacters(); // Display any initially defined characters (none in this case)
updateCharacterSelection(); // Setup character selection area

