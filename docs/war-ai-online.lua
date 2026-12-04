-- =============================================================================
-- Chrome Hounds — Online War Mode AI (host-side)
-- =============================================================================
-- Append to Event\lua\RegidentFunc.lua on the HOST.
-- Enables AI on the war-mode player-slot hounds (hound1_X / hound2_X).
-- These are the 12 seats in a 6v6 war/CTF match (e.g. event_302.lua).
--
-- Friendly (follow player): hound1_1..6, hound0_0..5
-- Enemy (attack player):    hound2_1..6
-- =============================================================================

local WARAI_READY = false
local waraiRetry = 0
local waraiTick = 0
local waraiFound = {}

local function EnableBot(name, behavior)
    if not CH_Event_ActorFind(name) then return false end
    CH_Event_ComEnableAI(name, true)
    CH_Event_ComEnableVoiceMacro(name, 1)
    CH_Event_ComEnableReplyOrder(name, 1)
    if behavior == "follow" then
        CH_Event_ComFollowHound(name, "player")
    else
        CH_Event_ComAttackHound(name, "player")
    end
    table.insert(waraiFound, name)
    return true
end

function WarAISetup()
    local friendly = 0
    local enemy = 0
    waraiFound = {}
    local i = 0

    -- Friendly team: hound1_1..6 (war CTF uses 1-based), hound0_0..5
    while i <= 6 do
        if EnableBot("hound1_" .. i, "follow") then friendly = friendly + 1 end
        if EnableBot("hound0_" .. i, "follow") then friendly = friendly + 1 end
        i = i + 1
    end

    -- Enemy team: hound2_1..6
    i = 0
    while i <= 6 do
        if EnableBot("hound2_" .. i, "attack") then enemy = enemy + 1 end
        i = i + 1
    end

    if friendly + enemy > 0 then
        WARAI_READY = true
        CH_Event_MsgShow("WAR AI: " .. friendly .. " friendly, " .. enemy .. " enemy")
        CH_Event_RegistTimer("WarAITick", 5.0, 0)
    else
        waraiRetry = waraiRetry + 1
        if waraiRetry < 40 then
            CH_Event_RegistTimer("WarAISetup", 4.0, 0)
        else
            CH_Event_MsgShow("WAR AI: no hounds found")
        end
    end
end

function WarAITick()
    if not WARAI_READY then return end
    waraiTick = waraiTick + 1
    if waraiTick == 2 then
        local i = 0
        while i <= 6 do
            if CH_Event_ActorFind("hound2_" .. i) then
                CH_Event_ComAttackHound("hound2_" .. i, "player")
            end
            i = i + 1
        end
    end
    if waraiTick < 12 then
        CH_Event_RegistTimer("WarAITick", 5.0, 0)
    end
end

function WarAIInit()
    CH_Event_RegistTimer("WarAISetup", 3.0, 0)
end

CH_Event_RegistTimer("WarAIInit", 2.0, 0)