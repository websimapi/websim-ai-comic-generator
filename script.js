// Ensure websim is available
if (!window.websim) {
    alert("Websim environment not detected. This application requires the websim platform.");
    // Disable UI elements if websim is not found
    document.getElementById('generate-character-btn').disabled = true;
    document.getElementById('start-comic-btn').disabled = true;
}

const generateCharacterBtn = document.getElementById('generate-character-btn');
const characterPromptInput = document.getElementById('character-prompt');
const charactersListDiv = document.getElementById('characters-list');
const characterSelectionDiv = document.getElementById('character-selection');
const storyPromptTextarea = document.getElementById('story-prompt');
const startComicBtn = document.getElementById('start-comic-btn');
const comicPanelsDiv = document.getElementById('comic-panels');
const loadingIndicator = document.getElementById('loading-indicator');

let characters = []; // Stores { id, name, description, visualDetails, seed, imageUrl }
let comicHistory = []; // Stores { panel_text, image_prompt_details, imageUrl }
let currentStoryPrompt = "";
let selectedCharacterIds = [];
let characterIdCounter = 0;
let storyConversationHistory = []; // For maintaining context with the LLM
const PANEL_COUNT = 6; // Number of pre-made panels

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
    startComicBtn.disabled = characters.length === 0 || storyPromptTextarea.value.trim() === '' || selectedCharacterIds.length === 0;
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
    startComicBtn.disabled = characters.length === 0 || storyPromptTextarea.value.trim() === '' || selectedCharacterIds.length === 0;
}

storyPromptTextarea.addEventListener('input', () => {
    startComicBtn.disabled = characters.length === 0 || storyPromptTextarea.value.trim() === '' || selectedCharacterIds.length === 0;
});

// --- Comic Generation ---
startComicBtn.addEventListener('click', startComic);

async function startComic() {
    currentStoryPrompt = storyPromptTextarea.value.trim();
    if (!currentStoryPrompt || selectedCharacterIds.length === 0) {
        alert("Please provide a story prompt and select at least one character.");
        return;
    }

    showLoading("Setting up comic...");

    comicHistory = [];
    comicPanelsDiv.innerHTML = ''; // Clear previous comic
    
    // Create pre-made empty panels
    for (let i = 0; i < PANEL_COUNT; i++) {
        const emptyPanel = document.createElement('div');
        emptyPanel.classList.add('panel', 'empty');
        emptyPanel.dataset.panelIndex = i;
        emptyPanel.addEventListener('click', function() {
            generatePanelForIndex(parseInt(this.dataset.panelIndex));
        });
        comicPanelsDiv.appendChild(emptyPanel);
    }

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

    hideLoading();
}

async function generatePanelForIndex(panelIndex) {
    // Don't generate if we haven't reached this index yet
    if (panelIndex > comicHistory.length) {
        alert("Please generate panels in sequence!");
        return;
    }
    
    // If we're regenerating an existing panel
    if (panelIndex < comicHistory.length) {
        // Could add regeneration logic here later
        alert("Panel already generated! Coming soon: ability to regenerate panels.");
        return;
    }

    const panelElement = document.querySelector(`.panel[data-panel-index="${panelIndex}"]`);
    if (!panelElement || !panelElement.classList.contains('empty')) {
        return; // Panel doesn't exist or is already generated
    }

    showLoading(`Generating panel ${panelIndex + 1}...`);

    try {
        const selectedChars = characters.filter(c => selectedCharacterIds.includes(c.id));
        
        // If not the first panel, add a user message to continue
        if (comicHistory.length > 0) {
            storyConversationHistory.push({ role: "user", content: "Generate the next panel." });
        }

        // Ensure history doesn't get too long
        if (storyConversationHistory.length > 10) {
            storyConversationHistory = [storyConversationHistory[0], ...storyConversationHistory.slice(-9)];
        }

        // Get panel text and image details from LLM
        let panelContentCompletion = await websim.chat.completions.create({
            messages: storyConversationHistory,
            json: true,
        });

        let panelContent = JSON.parse(panelContentCompletion.content);

        // Add LLM response to history
        storyConversationHistory.push({ role: "assistant", content: panelContentCompletion.content });

        // Construct image generation prompt
        const characterInfoForImage = selectedChars.map(c => `${c.name} (${c.visual_details})`).join(', ');
        const imageGenPrompt = `Comic book panel style. Scene: ${panelContent.image_prompt_details}. Featuring: ${characterInfoForImage}. Style: vibrant, dynamic comic art.`;

        // Use a seed for consistency
        const panelSeed = selectedChars.length > 0 ? selectedChars[0].seed + comicHistory.length : Math.floor(Math.random() * 100000);

        // Generate Panel Image
        const imageResult = await websim.imageGen({
            prompt: imageGenPrompt,
            seed: panelSeed,
            aspect_ratio: "16:9"
        });
        const panelImageUrl = imageResult.url;

        // Store panel history
        comicHistory.push({
            panel_text: panelContent.panel_text,
            image_prompt_details: panelContent.image_prompt_details,
            imageUrl: panelImageUrl
        });

        // Update the empty panel with content
        updatePanelWithContent(panelElement, panelImageUrl, panelContent.panel_text);

    } catch (error) {
        console.error("Error generating panel:", error);
        alert(`Failed to generate panel ${panelIndex + 1}. ${error.message || error}`);
    } finally {
        hideLoading();
    }
}

function updatePanelWithContent(panelElement, imageUrl, text) {
    // Remove empty class and click handler
    panelElement.classList.remove('empty');
    panelElement.innerHTML = '';
    
    // Create and add image
    const img = document.createElement('img');
    img.src = imageUrl;
    img.alt = `Comic panel ${comicHistory.length}`;
    panelElement.appendChild(img);
    
    // Create speech bubble
    const speechBubble = document.createElement('div');
    speechBubble.classList.add('speech-bubble');
    speechBubble.textContent = text;
    panelElement.appendChild(speechBubble);
    
    // Scroll to the panel
    panelElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// Initial setup
displayCharacters();
updateCharacterSelection();