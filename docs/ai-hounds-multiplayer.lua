-- Chrome Hounds -- Multiplayer AI Hounds (6v6)
-- Lua 5.0.2 compatible (no goto)
-- Uses native AI command layer confirmed via RE

-- Configuration
local AI_ENABLED = true
local UPDATE_INTERVAL = 0.5
local FOLLOW_DISTANCE = 50.0
local ATTACK_RANGE = 300.0
local PATROL_SPEED = 0.8
local COMBAT_SPEED = 1.2

-- State
local aiHounds = {}
local lastUpdate = 0
local matchStarted = false

-- Utility
function Distance(x1, y1, z1, x2, y2, z2)
    local dx = x2 - x1
    local dy = y2 - y1
    local dz = z2 - z1
    return math.sqrt(dx*dx + dy*dy + dz*dz)
end

function GetPos(name)
    local x, y, z = CH_Event_ActorGetPosition(name)
    if x then return x, y, z end
    return nil
end

function IsAlive(name)
    local hp = CH_Event_ActorGetHp(name)
    return hp and hp > 0
end

function EnableAI(name)
    CH_Event_ComEnableAI(name, true)
    CH_Event_ComEnableVoiceMacro(name, 1)
    CH_Event_ComEnableReplyOrder(name, 1)
    CH_Event_ActorSetVisible(name, 1)
end

-- Find nearest enemy
function FindNearestEnemy(x, y, z, excludeGroup)
    local nearest = nil
    local nearestDist = math.huge
    for group = 0, 1 do
        if group ~= excludeGroup then
            for idx = 0, 5 do
                local name = string.format("hound%d_%d", group, idx)
                if IsAlive(name) then
                    local hx, hy, hz = GetPos(name)
                    if hx then
                        local dist = Distance(x, y, z, hx, hy, hz)
                        if dist < nearestDist then
                            nearestDist = dist
                            nearest = name
                        end
                    end
                end
            end
        end
    end
    -- Check player
    if excludeGroup ~= 0 then
        local px, py, pz = GetPos("player")
        if px then
            local dist = Distance(x, y, z, px, py, pz)
            if dist < nearestDist then
                nearest = "player"
                nearestDist = dist
            end
        end
    end
    return nearest, nearestDist
end

-- Find nearest friendly
function FindNearestFriendly(x, y, z, excludeName)
    local nearest = nil
    local nearestDist = math.huge
    local px, py, pz = GetPos("player")
    if px and excludeName ~= "player" then
        local dist = Distance(x, y, z, px, py, pz)
        if dist < nearestDist then
            nearest = "player"
            nearestDist = dist
        end
    end
    local i = 1
    while i <= table.getn(aiHounds) do
        local ai = aiHounds[i]
        if ai.group == 0 and ai.name ~= excludeName and IsAlive(ai.name) then
            local hx, hy, hz = GetPos(ai.name)
            if hx then
                local dist = Distance(x, y, z, hx, hy, hz)
                if dist < nearestDist and dist > 0 then
                    nearest = ai.name
                    nearestDist = dist
                end
            end
        end
        i = i + 1
    end
    return nearest, nearestDist
end

-- Initialize
function InitAI()
    print("AI: Initializing...")

    -- Player's team (group 0, indices 1-5)
    local idx = 1
    while idx <= 5 do
        local name = string.format("hound0_%d", idx)
        EnableAI(name)
        table.insert(aiHounds, { name = name, group = 0, state = "follow", target = nil })
        print("AI: enabled on " .. name)
        idx = idx + 1
    end

    -- Enemy team (group 1, indices 0-5)
    idx = 0
    while idx <= 5 do
        local name = string.format("hound1_%d", idx)
        EnableAI(name)
        table.insert(aiHounds, { name = name, group = 1, state = "engage", target = nil })
        print("AI: enabled on " .. name)
        idx = idx + 1
    end

    print("AI: " .. table.getn(aiHounds) .. " hounds initialized")
end

-- Update AI
function UpdateAI()
    if not AI_ENABLED then return end
    if not matchStarted then return end

    local i = 1
    while i <= table.getn(aiHounds) do
        local ai = aiHounds[i]
        if not IsAlive(ai.name) then
            ai.state = "dead"
        else
            local hx, hy, hz = GetPos(ai.name)
            if hx then
                if ai.group == 0 then
                    -- Friendly: follow player, engage enemies
                    local px, py, pz = GetPos("player")
                    if px then
                        local distToPlayer = Distance(hx, hy, hz, px, py, pz)
                        if distToPlayer > FOLLOW_DISTANCE then
                            CH_Event_ComFollowHound(ai.name, "player")
                            CH_Event_ActorSetMoveSpeedScale(ai.name, PATROL_SPEED)
                            ai.state = "follow"
                        else
                            local enemy, enemyDist = FindNearestEnemy(hx, hy, hz, 0)
                            if enemy and enemyDist < ATTACK_RANGE then
                                CH_Event_ComAttackHound(ai.name, enemy)
                                CH_Event_ActorSetMoveSpeedScale(ai.name, COMBAT_SPEED)
                                ai.state = "engage"
                                ai.target = enemy
                            else
                                local angle = math.random() * 2 * math.pi
                                local patrolX = px + math.cos(angle) * 20
                                local patrolZ = pz + math.sin(angle) * 20
                                CH_Event_ActorSetTargetPoint(ai.name, patrolX, py, patrolZ)
                                CH_Event_ActorSetMoveSpeedScale(ai.name, PATROL_SPEED)
                                ai.state = "patrol"
                            end
                        end
                    end
                else
                    -- Enemy: attack player or nearest friendly
                    local px, py, pz = GetPos("player")
                    if px then
                        local distToPlayer = Distance(hx, hy, hz, px, py, pz)
                        if distToPlayer < ATTACK_RANGE then
                            CH_Event_ComAttackHound(ai.name, "player")
                            CH_Event_ActorSetMoveSpeedScale(ai.name, COMBAT_SPEED)
                            ai.state = "engage"
                            ai.target = "player"
                        else
                            CH_Event_ActorSetTargetPoint(ai.name, px, py, pz)
                            CH_Event_ActorSetMoveSpeedScale(ai.name, PATROL_SPEED)
                            ai.state = "patrol"
                        end
                    end
                end
            end
        end
        i = i + 1
    end
end

-- Timer callback
function AIUpdateTimer()
    UpdateAI()
    CH_Event_RegistTimer("AIUpdateTimer", UPDATE_INTERVAL, 0)
end

-- Chat
local chatMessages = {
    greeting = {"gl hf", "lets go", "ready up"},
    kill = {"nice", "got em", "one down"},
    death = {"gg", "nice shot", "well played"},
    tactical = {"watch left", "enemy spotted", "fall back"},
}

function SendBotChat(context)
    local pool = chatMessages[context]
    if pool then
        local msg = pool[math.random(table.getn(pool))]
        CH_Event_MsgShowIdWithGamerTag(0, msg)
    end
end

-- Entry points
function ON_MISSION_START()
    print("AI: Multiplayer mission started")
    InitAI()
    matchStarted = true
    CH_Event_RegistTimer("AIUpdateTimer", UPDATE_INTERVAL, 0)
    print("AI: Update loop started")
end

function ON_MISSION_END()
    print("AI: Mission ended")
    matchStarted = false
    CH_Event_UnRegistAll()
    local i = 1
    while i <= table.getn(aiHounds) do
        CH_Event_ComEnableAI(aiHounds[i].name, false)
        i = i + 1
    end
    aiHounds = {}
end

CH_Event_RegistTimer("ON_MISSION_START", 1.0, 0)